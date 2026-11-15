import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedShare,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { POST: createPageRoute } = await import("@app/api/pages/route");
const { POST: discardRoute } = await import("@app/api/pages/[pageId]/discard/route");
const { PATCH: patchPageRoute } = await import("@app/api/pages/[pageId]/route");
const { POST: restoreRoute } = await import("@app/api/pages/[pageId]/restore/route");
const { discardUntouchedPage, storedBodyBlank } = await import("@/server/db/queries/discard");
const { visibleTrash } = await import("@/server/db/queries/trash");
const { sidebarTree } = await import("@/server/db/queries/sidebar");

const NOW = "2026-01-01T00:00:00.000Z";

let env: TestEnv;
/** Every request the page's Durable Object got, and how it answers a discard check. */
let doCalls: { path: string; body: any }[];
let doAnswer: (body: any) => Response | Promise<Response>;

function installDurableObject() {
  doCalls = [];
  doAnswer = () => Response.json({ ok: true });
  (env as any).PAGE_DOC = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname;
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        doCalls.push({ path, body });
        if (path.endsWith("/discard-check")) return doAnswer(body);
        return Response.json({ ok: true });
      },
    }),
  };
}

async function newPage(
  userId = "alice",
  body: Record<string, unknown> = { parentType: "workspace_private", parentId: null },
) {
  signIn(userId);
  const res = await call(createPageRoute, { body });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function discard(pageId: string, userId = "alice") {
  signIn(userId);
  return (await call(discardRoute, { params: { pageId } })).body;
}

async function pageRow(pageId: string) {
  return (
    await rows<{
      archived: number;
      deleted_permanently_at: string | null;
      title: string;
    }>(env, "SELECT archived, deleted_permanently_at, title FROM pages WHERE id = ?", [pageId])
  )[0]!;
}

const exec = (sql: string, params: unknown[] = []) =>
  env.DB.prepare(sql)
    .bind(...params)
    .run();

beforeEach(async () => {
  env = installTestEnv();
  installDurableObject();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts", { members: { alice: "owner", bob: "editor" } });
});

describe("discarding a page that was never used", () => {
  it("discards a fresh untouched page: gone from the sidebar, not in Trash", async () => {
    const id = await newPage();
    const result = await discard(id);
    expect(result).toEqual({ discarded: true, to: "/w/easel" });

    const row = await pageRow(id);
    expect(row.archived).toBe(1);
    expect(row.deleted_permanently_at).not.toBeNull();
    // Trash is not where litter goes.
    const trash = await visibleTrash({ id: "alice", role: "member" } as any, "ws-default", ["ts"]);
    expect(trash.map((t) => t.id)).not.toContain(id);
    // No trace in Updates or Recents.
    expect(await rows(env, "SELECT 1 FROM activity WHERE page_id = ?", [id])).toEqual([]);
    expect(await rows(env, "SELECT 1 FROM page_visits WHERE page_id = ?", [id])).toEqual([]);
    // The body was asked about, as the creator.
    expect(doCalls.find((c) => c.path.endsWith("/discard-check"))?.body).toEqual({
      pageId: id,
      creatorId: "alice",
    });
  });

  it("lands on the parent page when the page sat inside one", async () => {
    const parent = await newPage("alice", {
      parentType: "teamspace",
      parentId: "ts",
      title: "Home",
    });
    const id = await newPage("alice", { parentType: "page", parentId: parent });
    expect(await discard(id)).toEqual({ discarded: true, to: `/${parent}` });
    // The parent was used (it has a child, even a discarded one): it stays.
    expect((await discard(parent)).discarded).toBe(false);
  });

  it("leaves the sidebar without it", async () => {
    const id = await newPage("alice", { parentType: "teamspace", parentId: "ts" });
    await discard(id);
    signIn("alice");
    const tree = await sidebarTree({
      user: { id: "alice", role: "member" },
      workspace: { id: "ws-default", settingsJson: {} },
      role: "member",
    } as any);
    expect(JSON.stringify(tree)).not.toContain(id);
  });

  it("does nothing when the Durable Object cannot vouch for the body", async () => {
    const id = await newPage();
    doAnswer = () => {
      throw new Error("no durable objects here");
    };
    expect(await discard(id)).toEqual({ discarded: false, reason: "body-unproven" });
    expect((await pageRow(id)).archived).toBe(0);
  });

  it("does nothing when the Durable Object answers with an error", async () => {
    const id = await newPage();
    doAnswer = () => new Response("Document unavailable", { status: 503 });
    expect(await discard(id)).toEqual({ discarded: false, reason: "body-unproven" });
    expect((await pageRow(id)).archived).toBe(0);
  });

  it("does nothing when the live body has something in it", async () => {
    const id = await newPage();
    doAnswer = () => Response.json({ ok: false, reason: "body" });
    expect(await discard(id)).toEqual({ discarded: false, reason: "body:body" });
    expect((await pageRow(id)).archived).toBe(0);
  });

  it("does nothing for someone who did not make the page", async () => {
    const id = await newPage("alice", { parentType: "teamspace", parentId: "ts" });
    expect(await discard(id, "bob")).toEqual({ discarded: false, reason: "not-creator" });
    expect(doCalls.some((c) => c.path.endsWith("/discard-check"))).toBe(false);
  });

  it("does nothing for someone who cannot even see it", async () => {
    const id = await newPage("alice");
    expect(await discard(id, "bob")).toEqual({ discarded: false, reason: "no-access" });
  });

  it("does nothing once anyone else has opened it", async () => {
    const id = await newPage("alice", { parentType: "teamspace", parentId: "ts" });
    await exec("INSERT INTO page_visits (user_id, page_id, visited_at) VALUES ('bob', ?, ?)", [
      id,
      NOW,
    ]);
    expect(await discard(id)).toEqual({ discarded: false, reason: "opened-by-others" });
  });

  it("still discards when only its creator opened it", async () => {
    const id = await newPage();
    await exec("INSERT INTO page_visits (user_id, page_id, visited_at) VALUES ('alice', ?, ?)", [
      id,
      NOW,
    ]);
    expect((await discard(id)).discarded).toBe(true);
  });

  it("does nothing for a page older than a day", async () => {
    const id = await newPage();
    await exec("UPDATE pages SET created_at = ? WHERE id = ?", [
      new Date(Date.now() - 25 * 3600_000).toISOString(),
      id,
    ]);
    expect(await discard(id)).toEqual({ discarded: false, reason: "too-old" });
  });

  it.each<[string, (id: string) => Promise<unknown>, string]>([
    ["a title", (id) => exec("UPDATE pages SET title = 'Groceries' WHERE id = ?", [id]), "title"],
    [
      "an icon",
      (id) =>
        exec(`UPDATE pages SET icon_json = '{"type":"emoji","emoji":"x"}' WHERE id = ?`, [id]),
      "icon",
    ],
    [
      "a cover",
      (id) =>
        exec(`UPDATE pages SET cover_json = '{"type":"gradient","id":"a"}' WHERE id = ?`, [id]),
      "cover",
    ],
    [
      "a description",
      (id) => exec("UPDATE pages SET description = 'later' WHERE id = ?", [id]),
      "description",
    ],
    ["a lock", (id) => exec("UPDATE pages SET locked = 1 WHERE id = ?", [id]), "locked"],
    [
      "text in the stored body",
      (id) =>
        exec("UPDATE page_documents SET snapshot_json = ?, plain_text = 'hi' WHERE page_id = ?", [
          JSON.stringify([{ type: "paragraph", content: [{ type: "text", text: "hi" }] }]),
          id,
        ]),
      "body",
    ],
    [
      "only an image in the stored body",
      (id) =>
        exec("UPDATE page_documents SET snapshot_json = ? WHERE page_id = ?", [
          JSON.stringify([{ type: "image", props: { url: "x" }, children: [] }]),
          id,
        ]),
      "body",
    ],
    [
      "only a divider in the stored body",
      (id) =>
        exec("UPDATE page_documents SET snapshot_json = ? WHERE page_id = ?", [
          JSON.stringify([{ type: "divider", children: [] }]),
          id,
        ]),
      "body",
    ],
    [
      "only a comment",
      (id) =>
        exec(
          "INSERT INTO comments (id, page_id, thread_id, author_id, body_json, created_at, updated_at) VALUES ('c1', ?, 't1', 'alice', '[]', ?, ?)",
          [id, NOW, NOW],
        ),
      "comments",
    ],
    [
      "a favorite",
      (id) =>
        exec("INSERT INTO page_favorites (user_id, page_id, sort_index) VALUES ('alice', ?, 1)", [
          id,
        ]),
      "favorited",
    ],
    ["a share", (id) => seedShare(env, id, "user", "bob", "view"), "shared"],
    [
      "a published copy",
      (id) =>
        exec(
          "INSERT INTO published_pages (page_id, slug, published_at, workspace_id) VALUES (?, 'p', ?, 'ws-default')",
          [id, NOW],
        ),
      "published",
    ],
    [
      "a saved version",
      (id) =>
        exec(
          "INSERT INTO page_versions (id, page_id, created_at, reason) VALUES ('v1', ?, ?, 'manual')",
          [id, NOW],
        ),
      "versions",
    ],
    [
      "a file once attached",
      (id) =>
        exec(
          "INSERT INTO file_refs (file_id, ref_type, ref_id, page_id, created_at) VALUES ('f1', 'block', 'b1', ?, ?)",
          [id, NOW],
        ),
      "files",
    ],
    [
      "a link from another page",
      (id) =>
        exec(
          "INSERT INTO page_block_index (page_id, block_id, block_type, ref_page_id) VALUES ('elsewhere', 'b1', 'mention', ?)",
          [id],
        ),
      "linked",
    ],
    [
      "a reminder",
      (id) =>
        exec(
          "INSERT INTO page_reminders (page_id, block_id, mention_key, user_id, remind_at, workspace_id) VALUES (?, 'b', 'k', 'alice', ?, 'ws-default')",
          [id, NOW],
        ),
      "referenced",
    ],
    [
      "a template flag",
      (id) =>
        exec(`UPDATE pages SET properties_cache_json = '{"__is_template":true}' WHERE id = ?`, [
          id,
        ]),
      "template",
    ],
  ])("keeps a page with %s", async (_name, touch, reason) => {
    const id = await newPage();
    await touch(id);
    expect(await discard(id)).toEqual({ discarded: false, reason });
    expect((await pageRow(id)).archived).toBe(0);
  });

  it("keeps a page with only a child page", async () => {
    const id = await newPage();
    await newPage("alice", { parentType: "page", parentId: id });
    expect(await discard(id)).toEqual({ discarded: false, reason: "children" });
  });

  it("keeps a page whose title was typed and cleared again", async () => {
    const id = await newPage();
    signIn("alice");
    await call(patchPageRoute, { method: "PATCH", params: { pageId: id }, body: { title: "Gro" } });
    await call(patchPageRoute, { method: "PATCH", params: { pageId: id }, body: { title: "" } });
    expect(await discard(id)).toEqual({ discarded: false, reason: "history" });
  });

  it("keeps a page whose title is only spaces, typed by someone", async () => {
    const id = await newPage();
    signIn("alice");
    await call(patchPageRoute, { method: "PATCH", params: { pageId: id }, body: { title: "   " } });
    expect(await discard(id)).toEqual({ discarded: false, reason: "history" });
  });

  it("never discards a database, or a database row", async () => {
    const id = await newPage();
    await exec("UPDATE pages SET kind = 'database' WHERE id = ?", [id]);
    expect(await discard(id)).toEqual({ discarded: false, reason: "not-a-page" });
    const row = await newPage();
    await exec(
      "UPDATE pages SET parent_type = 'database', parent_id = ?, database_id = ? WHERE id = ?",
      [id, id, row],
    );
    expect((await discard(row)).discarded).toBe(false);
  });

  it("is a no when asked twice", async () => {
    const id = await newPage();
    expect((await discard(id)).discarded).toBe(true);
    expect(await discard(id)).toEqual({ discarded: false, reason: "archived" });
  });
});

describe("races", () => {
  it("a title that lands while the body is being checked wins: the page stays", async () => {
    const id = await newPage();
    // The title save reaches D1 between the first read and the conditional write.
    doAnswer = async () => {
      await exec("UPDATE pages SET title = 'Last-second title' WHERE id = ?", [id]);
      return Response.json({ ok: true });
    };
    expect(await discard(id)).toEqual({ discarded: false, reason: "changed" });
    const row = await pageRow(id);
    expect(row.archived).toBe(0);
    expect(row.title).toBe("Last-second title");
    // The body, closed by the check, is opened to writes again.
    expect(doCalls.some((c) => c.path.endsWith("/archived") && c.body?.archived === false)).toBe(
      true,
    );
  });

  it("a comment that lands in the same window keeps the page too", async () => {
    const id = await newPage();
    doAnswer = async () => {
      await exec(
        "INSERT INTO comments (id, page_id, thread_id, author_id, body_json, created_at, updated_at) VALUES ('c9', ?, 't', 'alice', '[]', ?, ?)",
        [id, NOW, NOW],
      );
      return Response.json({ ok: true });
    };
    expect((await discard(id)).discarded).toBe(false);
    expect((await pageRow(id)).archived).toBe(0);
  });

  it("a snapshot of the body written in the same window keeps the page", async () => {
    const id = await newPage();
    doAnswer = async () => {
      await exec("UPDATE page_documents SET updated_at = ? WHERE page_id = ?", [
        "2099-01-01T00:00:00.000Z",
        id,
      ]);
      return Response.json({ ok: true });
    };
    expect((await discard(id)).discarded).toBe(false);
  });

  it("a title saved just after the discard brings the page back with it", async () => {
    const id = await newPage();
    expect((await discard(id)).discarded).toBe(true);
    signIn("alice");
    const res = await call(patchPageRoute, {
      method: "PATCH",
      params: { pageId: id },
      body: { title: "Typed in the last half second" },
    });
    expect(res.status).toBe(200);
    const row = await pageRow(id);
    expect(row.archived).toBe(0);
    expect(row.deleted_permanently_at).toBeNull();
    expect(row.title).toBe("Typed in the last half second");
  });

  it("an empty title saved after the discard does not bring it back", async () => {
    const id = await newPage();
    await discard(id);
    signIn("alice");
    const res = await call(patchPageRoute, {
      method: "PATCH",
      params: { pageId: id },
      body: { title: "" },
    });
    expect(res.status).toBe(409);
    expect((await pageRow(id)).archived).toBe(1);
  });

  it("a restore clears the discard mark", async () => {
    const id = await newPage();
    await discard(id);
    signIn("alice");
    expect((await call(restoreRoute, { params: { pageId: id } })).status).toBe(200);
    const row = await pageRow(id);
    expect(row.archived).toBe(0);
    expect(row.deleted_permanently_at).toBeNull();
  });

  it("works through the query directly with an injected clock", async () => {
    const id = await newPage();
    const later = Date.now() + 2 * 24 * 3600_000;
    expect(await discardUntouchedPage({ id: "alice" } as any, id, later)).toEqual({
      discarded: false,
      reason: "too-old",
    });
  });
});

describe("storedBodyBlank", () => {
  it.each<[string, string | null, string | null, boolean]>([
    ["no snapshot", null, "", true],
    ["an empty list", "[]", "", true],
    ["one empty paragraph", JSON.stringify([{ type: "paragraph", content: [] }]), "", true],
    ["plain text", "[]", "hi", false],
    [
      "a paragraph of spaces",
      JSON.stringify([{ type: "paragraph", content: [{ type: "text", text: " " }] }]),
      "",
      false,
    ],
    ["a divider", JSON.stringify([{ type: "divider" }]), "", false],
    ["unreadable JSON", "{oops", "", false],
    ["not a list", "{}", "", false],
  ])("%s", (_name, snapshot, plain, blank) => {
    expect(storedBodyBlank(snapshot, plain)).toBe(blank);
  });
});
