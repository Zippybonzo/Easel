import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const listRoute = await import("@app/api/pages/[pageId]/versions/route");
const versionRoute = await import("@app/api/pages/[pageId]/versions/[versionId]/route");
const restoreRoute = await import("@app/api/pages/[pageId]/versions/[versionId]/restore/route");
const { captureSessionVersion } = await import("@/server/db/queries/version-capture");

let env: TestEnv;

const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

async function seedVersion(
  id: string,
  options: {
    pageId?: string;
    at: string;
    by?: string | null;
    reason?: string;
    title?: string;
    blocks?: unknown[];
    description?: string | null;
  },
) {
  await env.DB.prepare(
    "INSERT INTO page_versions (id, page_id, snapshot_json, properties_json, title, icon_json, cover_json, description, plain_text, created_by, created_at, reason) VALUES (?, ?, ?, '{}', ?, ?, NULL, ?, '', ?, ?, ?)",
  )
    .bind(
      id,
      options.pageId ?? "doc",
      JSON.stringify(options.blocks ?? [paragraph("b1", `text ${id}`)]),
      options.title ?? `Title ${id}`,
      JSON.stringify({ type: "emoji", emoji: "📘" }),
      options.description ?? null,
      options.by ?? null,
      options.at,
      options.reason ?? "interval",
    )
    .run();
}

async function setDocument(pageId: string, blocks: unknown[], plainText: string, at: string) {
  await env.DB.prepare(
    "UPDATE page_documents SET snapshot_json = ?, plain_text = ?, updated_at = ? WHERE page_id = ?",
  )
    .bind(JSON.stringify(blocks), plainText, at, pageId)
    .run();
}

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "vic");
  await seedUser(env, "eve");
  await env.DB.prepare("UPDATE users SET global_name = 'Alice Liddell' WHERE id = 'alice'").run();
  await seedTeamspace(env, "ts", {
    access: "private",
    members: { alice: "owner", vic: "viewer" },
  });
  await seedPage(env, "doc", {
    teamspaceId: "ts",
    title: "Live title",
    snapshot: [paragraph("b1", "live text")],
  });
  await seedPage(env, "other", { teamspaceId: "ts", title: "Other page" });
  signIn("alice");
});

describe("listing versions", () => {
  it("pages through versions newest first with author names", async () => {
    for (let i = 1; i <= 5; i++)
      await seedVersion(`v${i}`, { at: `2026-03-0${i}T10:00:00.000Z`, by: "alice" });
    const first = await call(listRoute.GET, { path: "/?limit=2", params: { pageId: "doc" } });
    expect(first.status).toBe(200);
    expect(first.body.versions.map((v: any) => v.id)).toEqual(["v5", "v4"]);
    expect(first.body.versions[0].author).toEqual({
      id: "alice",
      name: "Alice Liddell",
      avatarUrl: null,
    });
    expect(first.body.nextCursor).toBeTruthy();

    const second = await call(listRoute.GET, {
      path: `/?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`,
      params: { pageId: "doc" },
    });
    expect(second.body.versions.map((v: any) => v.id)).toEqual(["v3", "v2"]);
    const third = await call(listRoute.GET, {
      path: `/?limit=2&cursor=${encodeURIComponent(second.body.nextCursor)}`,
      params: { pageId: "doc" },
    });
    expect(third.body.versions.map((v: any) => v.id)).toEqual(["v1"]);
    expect(third.body.nextCursor).toBeNull();
  });

  it("breaks timestamp ties by id so no version is skipped", async () => {
    await seedVersion("va", { at: "2026-03-01T10:00:00.000Z" });
    await seedVersion("vb", { at: "2026-03-01T10:00:00.000Z" });
    await seedVersion("vc", { at: "2026-03-01T10:00:00.000Z" });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: any = await call(listRoute.GET, {
        path: `/?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        params: { pageId: "doc" },
      });
      seen.push(...page.body.versions.map((v: any) => v.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(["vc", "vb", "va"]);
  });

  it("needs view access to the page", async () => {
    await seedVersion("v1", { at: "2026-03-01T10:00:00.000Z" });
    signIn("eve");
    expect((await call(listRoute.GET, { params: { pageId: "doc" } })).status).toBe(404);
    signIn("vic");
    expect((await call(listRoute.GET, { params: { pageId: "doc" } })).status).toBe(200);
  });
});

describe("reading a version", () => {
  it("returns everything needed to draw the page", async () => {
    await seedVersion("v1", {
      at: "2026-03-01T10:00:00.000Z",
      by: "alice",
      title: "Old title",
      description: "Old description",
      blocks: [paragraph("b1", "old text")],
    });
    signIn("vic");
    const res = await call(versionRoute.GET, { params: { pageId: "doc", versionId: "v1" } });
    expect(res.status).toBe(200);
    expect(res.body.version).toMatchObject({
      id: "v1",
      pageId: "doc",
      title: "Old title",
      description: "Old description",
      icon: { type: "emoji", emoji: "📘" },
      cover: null,
      reason: "interval",
      author: { id: "alice", name: "Alice Liddell" },
    });
    expect(res.body.version.blocks[0].content[0].text).toBe("old text");
  });

  it("serves the live page as the current version", async () => {
    const res = await call(versionRoute.GET, { params: { pageId: "doc", versionId: "current" } });
    expect(res.status).toBe(200);
    expect(res.body.version.id).toBe("current");
    expect(res.body.version.title).toBe("Live title");
    expect(res.body.version.blocks[0].content[0].text).toBe("live text");
  });

  it("does not leak another page's version", async () => {
    await seedVersion("v-other", { pageId: "other", at: "2026-03-01T10:00:00.000Z" });
    const res = await call(versionRoute.GET, { params: { pageId: "doc", versionId: "v-other" } });
    expect(res.status).toBe(404);
  });
});

describe("saving a version by hand", () => {
  it("needs edit access and skips a duplicate of the latest version", async () => {
    signIn("vic");
    expect((await call(listRoute.POST, { method: "POST", params: { pageId: "doc" } })).status).toBe(
      403,
    );
    signIn("alice");
    const first = await call(listRoute.POST, { method: "POST", params: { pageId: "doc" } });
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    const again = await call(listRoute.POST, { method: "POST", params: { pageId: "doc" } });
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ id: first.body.id, created: false });
    const saved = await rows<{ reason: string; created_by: string; title: string }>(
      env,
      "SELECT reason, created_by, title FROM page_versions WHERE page_id = 'doc'",
    );
    expect(saved).toEqual([{ reason: "manual", created_by: "alice", title: "Live title" }]);
  });
});

describe("restoring a version", () => {
  beforeEach(async () => {
    await seedVersion("v1", {
      at: "2026-03-01T10:00:00.000Z",
      title: "Old title",
      description: "Old description",
      blocks: [paragraph("b1", "old text")],
    });
  });

  const restore = (versionId = "v1") =>
    call(restoreRoute.POST, { method: "POST", params: { pageId: "doc", versionId } });

  it("brings back the content, title and description and keeps the page it replaced", async () => {
    const res = await restore();
    expect(res.status).toBe(200);
    const [page] = await rows<{ title: string; description: string }>(
      env,
      "SELECT title, description FROM pages WHERE id = 'doc'",
    );
    expect(page).toEqual({ title: "Old title", description: "Old description" });
    const [doc] = await rows<{ snapshot_json: string }>(
      env,
      "SELECT snapshot_json FROM page_documents WHERE page_id = 'doc'",
    );
    expect(JSON.parse(doc!.snapshot_json)[0].content[0].text).toBe("old text");

    const before = await call(versionRoute.GET, {
      params: { pageId: "doc", versionId: res.body.previousVersionId },
    });
    expect(before.body.version.reason).toBe("pre_restore");
    expect(before.body.version.title).toBe("Live title");
    expect(before.body.version.blocks[0].content[0].text).toBe("live text");
  });

  it("needs edit access", async () => {
    signIn("vic");
    expect((await restore()).status).toBe(403);
    signIn("eve");
    expect((await restore()).status).toBe(404);
  });

  it("refuses while the page is locked", async () => {
    await env.DB.prepare("UPDATE pages SET locked = 1 WHERE id = 'doc'").run();
    const res = await restore();
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/unlock/i);
  });

  it("will not restore the live page onto itself", async () => {
    expect((await restore("current")).status).toBe(400);
  });
});

describe("session versions", () => {
  const versionsOf = () =>
    rows<{ created_at: string; created_by: string | null; title: string; reason: string }>(
      env,
      "SELECT created_at, created_by, title, reason FROM page_versions WHERE page_id = 'doc' ORDER BY created_at",
    );

  beforeEach(async () => {
    await env.DB.prepare(
      "UPDATE pages SET last_edited_by = 'alice', last_edited_at = '2026-03-02T09:30:00.000Z' WHERE id = 'doc'",
    ).run();
    await setDocument(
      "doc",
      [paragraph("b1", "end of session")],
      "end of session",
      "2026-03-02T09:30:00.000Z",
    );
  });

  it("keeps the stored page, stamped with when and by whom it was last saved", async () => {
    expect(await captureSessionVersion(env.DB, "doc")).toBe(true);
    expect(await versionsOf()).toEqual([
      {
        created_at: "2026-03-02T09:30:00.000Z",
        created_by: "alice",
        title: "Live title",
        reason: "interval",
      },
    ]);
  });

  it("captures each saved state once", async () => {
    expect(await captureSessionVersion(env.DB, "doc")).toBe(true);
    expect(await captureSessionVersion(env.DB, "doc")).toBe(false);
    await setDocument(
      "doc",
      [paragraph("b1", "end of session")],
      "end of session",
      "2026-03-02T11:00:00.000Z",
    );
    expect(await captureSessionVersion(env.DB, "doc")).toBe(false);
    await setDocument(
      "doc",
      [paragraph("b1", "next session")],
      "next session",
      "2026-03-02T12:00:00.000Z",
    );
    expect(await captureSessionVersion(env.DB, "doc")).toBe(true);
    expect((await versionsOf()).map((v) => v.created_at)).toEqual([
      "2026-03-02T09:30:00.000Z",
      "2026-03-02T12:00:00.000Z",
    ]);
  });

  it("skips blank pages and paused workspaces", async () => {
    await setDocument("doc", [paragraph("b1", "")], "", "2026-03-02T09:30:00.000Z");
    expect(await captureSessionVersion(env.DB, "doc")).toBe(false);
    await setDocument("doc", [paragraph("b1", "words")], "words", "2026-03-02T09:30:00.000Z");
    await env.DB.prepare("UPDATE workspace SET status = 'suspended'").run();
    expect(await captureSessionVersion(env.DB, "doc")).toBe(false);
    expect(await versionsOf()).toEqual([]);
  });
});
