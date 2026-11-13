import { beforeEach, describe, expect, it, vi } from "vitest";

const posts: { url: string; body: unknown }[] = [];
let members: { id: string; name: string; username: string; avatarUrl: null }[] = [];
let recent: { id: string; title: string; icon_json: null }[] = [];
let hits: { pageId: string; title: string; icon: null; kind: "page" }[] = [];
let around = { involved: [] as string[], sharedWith: [] as string[] };

vi.mock("@/lib/fetcher", () => ({
  workspaceHeaders: () => ({ "x-easel-workspace": "ws" }),
  apiGet: async (url: string) => {
    if (url.startsWith("/api/members")) return { users: members };
    if (url === "/api/pages/recent") return recent;
    if (url.startsWith("/api/search")) return { hits };
    if (url.endsWith("/mentions")) return around;
    throw new Error(`unexpected ${url}`);
  },
  apiPost: async (url: string, body: unknown) => {
    posts.push({ url, body });
    return {};
  },
}));

const { atMenuItems, pageLinkItems } = await import("@/editor/mention-items");

const person = (id: string, name: string) => ({ id, name, username: id, avatarUrl: null });
const page = (id: string) => ({ id, title: id, icon_json: null });

function fakeEditor(mentioned: string[] = []) {
  const inserted: unknown[] = [];
  return {
    inserted,
    insertInlineContent: (content: unknown[]) => inserted.push(content[0]),
    getTextCursorPosition: () => ({ block: { id: "block-7" } }),
    prosemirrorState: {
      doc: {
        descendants: (fn: (node: unknown) => void) => {
          for (const id of mentioned)
            fn({ type: { name: "mention" }, attrs: { kind: "user", id } });
        },
      },
    },
  };
}

const awarenessOf = (...ids: string[]) =>
  ({
    getStates: () => new Map(ids.map((id, i) => [i, { user: { id } }])),
  }) as any;

let n = 0;
// The menu caches the member list for a minute; each test starts past that.
const nextMinute = () => vi.setSystemTime(Date.now() + 120_000);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  nextMinute();
  posts.length = 0;
  // Each test gets its own page so the per-page people cache starts empty.
  n++;
  members = [
    person("me", "Me Myself"),
    person("ada", "Ada Lovelace"),
    person("tom", "Tom Baker"),
    person("kit", "Kit Marlowe"),
  ];
  recent = [page(`here-${n}`), page("came-from"), page("older")];
  hits = [];
  around = { involved: [], sharedWith: [] };
});

const titles = (items: { title: string }[]) => items.map((i) => i.title);
const groups = (items: { group?: string }[]) => [...new Set(items.map((i) => i.group))];

describe("the @ menu", () => {
  it("leaves out the page you're on, so the first page is the one you came from", async () => {
    const items = await atMenuItems(fakeEditor(), "", "me", { pageId: `here-${n}` });
    const pages = items.filter((i) => i.kind === "page");
    expect(titles(pages)).toEqual(["came-from", "older"]);
  });

  it("ranks people around the page first and you last", async () => {
    around = { involved: ["kit"], sharedWith: [] };
    const items = await atMenuItems(fakeEditor(), "", "me", {
      pageId: `here-${n}`,
      awareness: awarenessOf("tom", "me"),
    });
    expect(titles(items.filter((i) => i.kind === "user"))).toEqual([
      "Tom Baker",
      "Kit Marlowe",
      "Ada Lovelace",
      "Me Myself",
    ]);
    // Someone mentioned in the open document counts before the stored copy catches up.
    around = { involved: [], sharedWith: [] };
    const fresh = await atMenuItems(fakeEditor(["ada"]), "", "me", { pageId: "elsewhere" });
    expect(fresh[0]).toMatchObject({ kind: "user", title: "Ada Lovelace" });
  });

  it("puts the Date group first when the whole query is a date", async () => {
    const items = await atMenuItems(fakeEditor(), "next friday", "me", { pageId: `here-${n}` });
    expect(groups(items)[0]).toBe("Date");
    const reminder = await atMenuItems(fakeEditor(), "remind me friday", "me", {
      pageId: `here-${n}`,
    });
    expect(groups(reminder)[0]).toBe("Date");
  });

  it("keeps people first when a name starts the same way as the date", async () => {
    const items = await atMenuItems(fakeEditor(), "tom", "me", { pageId: `here-${n}` });
    expect(items[0]).toMatchObject({ kind: "user", title: "Tom Baker" });
    members = members.filter((m) => m.id !== "tom");
    nextMinute();
    const date = await atMenuItems(fakeEditor(), "tom", "me", { pageId: `here-${n}` });
    expect(groups(date)[0]).toBe("Date");
  });

  it("asks the server to notify the person picked, with the block they're in", async () => {
    const editor = fakeEditor();
    const items = await atMenuItems(editor, "ada", "me", { pageId: `here-${n}` });
    items.find((i) => i.title === "Ada Lovelace")!.onItemClick();
    expect(editor.inserted[0]).toMatchObject({ props: { kind: "user", id: "ada" } });
    expect(posts).toEqual([
      { url: `/api/pages/here-${n}/mentions`, body: { userId: "ada", blockId: "block-7" } },
    ]);

    const self = await atMenuItems(editor, "me", "me", { pageId: `here-${n}` });
    self.find((i) => i.title === "Me Myself")!.onItemClick();
    expect(posts).toHaveLength(1);
  });
});

describe("the [[ menu", () => {
  it("leaves out the page you're on from recents and search results", async () => {
    const recents = await pageLinkItems(fakeEditor(), "", { pageId: `here-${n}` });
    expect(titles(recents)[0]).toBe("came-from");
    hits = [
      { pageId: `here-${n}`, title: "Here", icon: null, kind: "page" },
      { pageId: "other", title: "Other", icon: null, kind: "page" },
    ];
    const found = await pageLinkItems(fakeEditor(), "he", { pageId: `here-${n}` });
    expect(titles(found.filter((i) => i.kind === "page"))).toEqual(["Other"]);
  });
});
