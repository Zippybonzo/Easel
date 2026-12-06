import type { AccountDTO, LabelDTO, ThreadRow } from "@/lib/mail/types";
import {
  applyPatch,
  avatarColor,
  baseView,
  cleanLocalPart,
  dayBucket,
  filterChips,
  flatten,
  gridTemplate,
  groupInverses,
  groupRows,
  initialsOf,
  insertSorted,
  invertPatch,
  mailHref,
  matchesFilter,
  neighbour,
  parseMailRoute,
  patchMessage,
  peopleLabel,
  queryString,
  sameView,
  shortDate,
  toQuery,
} from "@/lib/mail/ui";
import { describe, expect, it } from "vitest";

const row = (over: Partial<ThreadRow> = {}): ThreadRow => ({
  id: "t1",
  accountId: "a1",
  subject: "Hello",
  snippet: "world",
  people: [{ name: "Ada Lovelace", address: "ada@x.io", outgoing: false }],
  lastMessageAt: "2026-03-04T12:00:00.000Z",
  messageCount: 1,
  unread: true,
  starred: false,
  inInbox: true,
  trashed: false,
  spam: false,
  hasAttachment: false,
  summary: null,
  labelIds: [],
  autoLabelIds: [],
  ...over,
});

const labels: LabelDTO[] = [
  { id: "l1", name: "Recruiting", color: "blue", description: null, auto: false, count: 0 },
  { id: "l2", name: "Bugs", color: "red", description: "bug reports", auto: true, count: 0 },
];
const accounts: AccountDTO[] = [
  {
    id: "a1",
    kind: "gmail",
    address: "me@gmail.com",
    name: "Me",
    color: "green",
    signature: null,
    status: "active",
    syncState: "idle",
    syncError: null,
    lastSyncedAt: null,
    unread: 0,
  },
];

describe("routes", () => {
  it("reads folders, views, labels and the open thread", () => {
    expect(parseMailRoute("", "")).toEqual({
      loc: { kind: "folder", folder: "inbox" },
      thread: null,
      account: null,
    });
    expect(parseMailRoute("sent", "?t=abc&a=x")).toEqual({
      loc: { kind: "folder", folder: "sent" },
      thread: "abc",
      account: "x",
    });
    expect(parseMailRoute("v/v1", "").loc).toEqual({ kind: "view", id: "v1" });
    expect(parseMailRoute("l/l9", "").loc).toEqual({ kind: "label", id: "l9" });
    expect(parseMailRoute("nonsense", "").loc).toEqual({ kind: "folder", folder: "inbox" });
  });

  it("writes them back", () => {
    expect(mailHref("acme", {})).toBe("/w/acme/mail");
    expect(mailHref("acme", { loc: { kind: "folder", folder: "trash" }, thread: "t" })).toBe(
      "/w/acme/mail/trash?t=t",
    );
    expect(mailHref("acme", { loc: { kind: "view", id: "v1" }, account: "a1" })).toBe(
      "/w/acme/mail/v/v1?a=a1",
    );
  });
});

describe("views and queries", () => {
  it("builds a label's view and an account narrowing", () => {
    const v = baseView({ kind: "label", id: "l1" }, [], "a1", ["from", "subject"]);
    expect(v.filter).toEqual({ folder: "all", labelIds: ["l1"], accountId: "a1" });
    expect(toQuery(v)).toMatchObject({ folder: "all", sort: "newest", account: "a1", label: "l1" });
  });

  it("only sends what the server can use", () => {
    const v = baseView({ kind: "folder", folder: "inbox" }, [], null, []);
    const q = toQuery({
      ...v,
      filter: { folder: "inbox", unread: true, starred: true, q: " hi " },
    });
    expect(q).toMatchObject({ folder: "inbox", sort: "newest", unread: true, q: "hi" });
    expect(JSON.parse(q.filter!)).toMatchObject({ folder: "inbox", unread: true, starred: true });
    expect(queryString(q)).toMatch(/^folder=inbox&sort=newest&unread=true&q=hi&filter=/);
  });

  it("tells a changed view from a saved one", () => {
    const a = baseView({ kind: "folder", folder: "inbox" }, [], null, ["from"]);
    expect(sameView(a, { ...a })).toBe(true);
    expect(sameView(a, { ...a, group: "label" })).toBe(false);
    expect(sameView(a, { ...a, filter: { folder: "inbox", unread: true } })).toBe(false);
  });
});

describe("matchesFilter", () => {
  it("knows the folders it can", () => {
    expect(matchesFilter(row(), { folder: "inbox" })).toBe(true);
    expect(matchesFilter(row({ inInbox: false }), { folder: "inbox" })).toBe(false);
    expect(matchesFilter(row({ inInbox: false }), { folder: "archive" })).toBe(true);
    expect(matchesFilter(row({ trashed: true }), { folder: "all" })).toBe(false);
    expect(matchesFilter(row({ trashed: true }), { folder: "trash" })).toBe(true);
    // A row cannot say whether it was sent, so Sent never drops it.
    expect(matchesFilter(row(), { folder: "sent" })).toBe(true);
  });

  it("applies the extra filters", () => {
    const t = row({ labelIds: ["l1"], hasAttachment: true });
    expect(matchesFilter(t, { folder: "inbox", labelIds: ["l1"], hasAttachment: true })).toBe(true);
    expect(matchesFilter(t, { folder: "inbox", notLabelIds: ["l1"] })).toBe(false);
    expect(matchesFilter(t, { folder: "inbox", from: "LOVELACE" })).toBe(true);
    expect(matchesFilter(t, { folder: "inbox", from: "bob" })).toBe(false);
    expect(matchesFilter(t, { folder: "inbox", q: "hello" })).toBe(true);
    expect(matchesFilter(t, { folder: "inbox", starred: true })).toBe(false);
  });
});

describe("patches", () => {
  it("applies and inverts", () => {
    const t = row({ labelIds: ["l1"], autoLabelIds: ["l1"] });
    const patch = { inInbox: false, unread: false, addLabelIds: ["l2"], removeLabelIds: ["l1"] };
    const next = applyPatch(t, patch);
    expect(next).toMatchObject({
      inInbox: false,
      unread: false,
      labelIds: ["l2"],
      autoLabelIds: [],
    });
    expect(applyPatch(next, invertPatch(t, patch))).toMatchObject({
      inInbox: true,
      unread: true,
      labelIds: expect.arrayContaining(["l1"]),
    });
  });

  it("leaves out changes that changed nothing", () => {
    expect(invertPatch(row({ starred: true }), { starred: true })).toEqual({});
  });

  it("batches undo by kind", () => {
    const rows = [row({ id: "a" }), row({ id: "b" }), row({ id: "c", inInbox: false })];
    const groups = groupInverses(rows, { inInbox: false });
    expect(groups).toEqual([{ ids: ["a", "b"], patch: { inInbox: true } }]);
  });

  it("describes what happened", () => {
    expect(patchMessage({ inInbox: false }, 1)).toBe("Conversation archived");
    expect(patchMessage({ trashed: true }, 3)).toBe("3 conversations moved to trash");
  });
});

describe("rows", () => {
  it("puts an undone row back in order", () => {
    const a = row({ id: "a", lastMessageAt: "2026-03-04T10:00:00Z" });
    const b = row({ id: "b", lastMessageAt: "2026-03-04T12:00:00Z" });
    const c = row({ id: "c", lastMessageAt: "2026-03-04T11:00:00Z" });
    expect(insertSorted([b, a], c, "newest").map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(insertSorted([a, b], c, "oldest").map((r) => r.id)).toEqual(["a", "c", "b"]);
  });

  it("picks what to open after one leaves", () => {
    const rows = [row({ id: "a" }), row({ id: "b" }), row({ id: "c" })];
    expect(neighbour(rows, "b")).toBe("c");
    expect(neighbour(rows, "c")).toBe("b");
    expect(neighbour([rows[0]!], "a")).toBeNull();
  });
});

describe("people and dates", () => {
  it("shortens people", () => {
    const people = [
      { name: "Ada Lovelace", address: "ada@x.io", outgoing: false },
      { name: "", address: "me@x.io", outgoing: true },
      { name: "Ada L", address: "ADA@x.io", outgoing: false },
      { name: "Bob", address: "bob@x.io", outgoing: false },
      { name: "Cy", address: "cy@x.io", outgoing: false },
      { name: "Di", address: "di@x.io", outgoing: false },
    ];
    expect(peopleLabel(people.slice(0, 3))).toBe("Ada, me");
    expect(peopleLabel(people)).toBe("Ada, me, Bob +2");
  });

  it("formats dates by distance", () => {
    const now = new Date("2026-03-04T15:00:00");
    expect(shortDate("2026-03-04T09:30:00", now)).toMatch(/9:30/);
    expect(shortDate("2026-01-02T09:30:00", now)).toMatch(/Jan/);
    expect(shortDate("2025-01-02T09:30:00", now)).toMatch(/2025/);
    expect(shortDate("nope", now)).toBe("");
  });

  it("buckets days", () => {
    const now = new Date("2026-03-10T12:00:00");
    expect(dayBucket("2026-03-10T01:00:00", now).label).toBe("Today");
    expect(dayBucket("2026-03-09T23:00:00", now).label).toBe("Yesterday");
    expect(dayBucket("2026-03-06T10:00:00", now).label).toBe("Earlier this week");
    expect(dayBucket("2026-02-20T10:00:00", now).label).toBe("Earlier this month");
    expect(dayBucket("2025-11-02T10:00:00", now).label).toMatch(/November/);
  });

  it("is stable about colour and initials", () => {
    expect(avatarColor("ada@x.io")).toBe(avatarColor("ada@x.io"));
    expect(initialsOf("Ada Lovelace", "ada@x.io")).toBe("AL");
    expect(initialsOf("", "bob.smith@x.io")).toBe("BS");
  });

  it("cleans a claimed address", () => {
    expect(cleanLocalPart("Thomas@zippee.me")).toBe("thomas");
    expect(cleanLocalPart("a b!c")).toBe("abc");
  });
});

describe("grouping", () => {
  const rows = [
    row({ id: "1", labelIds: ["l2"], lastMessageAt: "2026-03-10T10:00:00" }),
    row({ id: "2", labelIds: ["l1", "l2"], lastMessageAt: "2026-03-09T10:00:00" }),
    row({ id: "3", labelIds: [], lastMessageAt: "2026-03-01T10:00:00" }),
  ];
  const ctx = { labels, accounts, now: new Date("2026-03-10T12:00:00") };

  it("groups by label with the unlabelled last", () => {
    const g = groupRows(rows, "label", ctx);
    expect(g.map((x) => x.label)).toEqual(["Bugs", "Recruiting", "No label"]);
    expect(g[0]!.rows.map((r) => r.id)).toEqual(["1"]);
  });

  it("groups by day, newest first, and by account", () => {
    expect(groupRows(rows, "day", ctx).map((x) => x.label)).toEqual([
      "Today",
      "Yesterday",
      "Earlier this month",
    ]);
    expect(groupRows(rows, "account", ctx)).toHaveLength(1);
    expect(groupRows(rows, "none", ctx)).toEqual([{ key: "all", label: "", rows }]);
  });

  it("flattens, skipping collapsed groups", () => {
    const g = groupRows(rows, "day", ctx);
    const flat = flatten(g, new Set(["1-yesterday"]));
    expect(flat.map((r) => r.kind)).toEqual(["group", "thread", "group", "group", "thread"]);
    expect(flatten(groupRows(rows, "none", ctx), new Set()).every((r) => r.kind === "thread")).toBe(
      true,
    );
  });
});

describe("chips and columns", () => {
  it("makes a removable chip per filter", () => {
    const filter = { folder: "inbox" as const, labelIds: ["l1"], unread: true, from: "ada" };
    const chips = filterChips(filter, { labels, accounts });
    expect(chips.map((c) => c.label)).toEqual(["Recruiting", "Unread", "From “ada”"]);
    expect(chips[0]!.clear(filter).labelIds).toEqual([]);
    expect(chips[1]!.clear(filter).unread).toBeUndefined();
  });

  it("lays columns out in a fixed order", () => {
    expect(gridTemplate(["received", "from"])).toBe("36px minmax(140px, 200px) 96px");
  });
});
