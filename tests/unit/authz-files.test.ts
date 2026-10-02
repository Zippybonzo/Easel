import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { GET: readFile } = await import("@app/api/files/[fileId]/route");
const { POST: presign } = await import("@app/api/files/presign/route");
const { POST: complete } = await import("@app/api/files/[fileId]/complete/route");
const { POST: duplicate } = await import("@app/api/pages/[pageId]/duplicate/route");
const { PATCH: patchWorkspace } = await import("@app/api/workspace/route");
const { PATCH: patchValues } = await import("@app/api/rows/[pageId]/values/route");
const { POST: bulkUpdate } = await import("@app/api/databases/[databaseId]/bulk-update/route");
const { syncPageFileRefs, unreferencedFiles, fileIdsInBlocks, canReadFile } = await import(
  "@/server/files"
);
const { handleJob } = await import("@/server/queue/handlers");
const { defaultWorkspace, invalidateWorkspace } = await import("@/server/tenancy/workspaces");
const getWorkspace = async () => {
  invalidateWorkspace();
  return (await defaultWorkspace())!;
};

const ALICE_FILE = "01JAAAAAAAAAAAAAAAAAAAAAAA";
const OTHER_FILE = "01JCCCCCCCCCCCCCCCCCCCCCCC";
const SHA = "a".repeat(64);

let env: TestEnv;

async function seedFile(
  id: string,
  uploadedBy: string,
  options: { status?: string; sha256?: string; createdAt?: string } = {},
) {
  const key = `uploads/${id}/file.png`;
  await env.DB.prepare(
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, created_at, updated_at, workspace_id) VALUES (?, ?, 'file.png', 'image/png', 3, ?, ?, ?, ?, ?, 'ws-default')",
  )
    .bind(
      id,
      key,
      options.sha256 ?? `sha-${id}`,
      uploadedBy,
      options.status ?? "ready",
      options.createdAt ?? "2026-01-01",
      "2026-01-01",
    )
    .run();
  env.objects.set(key, new Uint8Array([1, 2, 3]));
}

const imageBlock = (id: string, fileId: string) => ({
  id,
  type: "image",
  props: { url: `/api/files/${fileId}`, name: "file.png" },
  content: undefined,
  children: [],
});

const read = (fileId: string) => call(readFile, { params: { fileId } });

const alice = { id: "alice", role: "member" } as any;

async function seedFilesDatabase(databaseId: string, rowId: string, teamspaceId = "ts-open") {
  await seedPage(env, databaseId, { teamspaceId, kind: "database" });
  await seedPage(env, rowId, {
    parentType: "database",
    parentId: databaseId,
    databaseId,
    teamspaceId,
  });
  await env.DB.prepare(
    "INSERT INTO databases (page_id, title_property_id, created_at, updated_at) VALUES (?, ?, '2026', '2026')",
  )
    .bind(databaseId, `${databaseId}-title`)
    .run();
  await env.DB.prepare(
    "INSERT INTO properties (id, database_id, name, type, config_json, created_at, updated_at) VALUES (?, ?, 'Files', 'files', '{}', '2026', '2026')",
  )
    .bind(`${databaseId}-files`, databaseId)
    .run();
  return `${databaseId}-files`;
}

const attach = (rowId: string, propertyId: string, fileIds: string[]) =>
  call(patchValues, {
    method: "PATCH",
    params: { pageId: rowId },
    body: { values: { [propertyId]: fileIds } },
  });

const claim = (pageId: string, userId: string, fileIds: string[]) =>
  handleJob({ type: "sync_file_refs", pageId, claims: [{ userId, fileIds }] });

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "olivia", "owner");
  await seedTeamspace(env, "ts-open");
  await seedFile(ALICE_FILE, "alice", { sha256: SHA });
});

describe("upload dedup", () => {
  it("does not hand another user's file to someone who knows its hash", async () => {
    signIn("bob");
    const { status, body } = await call(presign, {
      body: { name: "copy.png", mime: "image/png", size: 3, sha256: SHA },
    });
    expect(status).toBe(200);
    expect(body.deduped).toBe(false);
    expect(body.fileId).not.toBe(ALICE_FILE);
    const created = await rows<{ uploaded_by: string; status: string }>(
      env,
      "SELECT uploaded_by, status FROM files WHERE id = ?",
      [body.fileId],
    );
    expect(created).toEqual([{ uploaded_by: "bob", status: "pending" }]);
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("still dedupes the uploader's own files", async () => {
    signIn("alice");
    const { body } = await call(presign, {
      body: { name: "again.png", mime: "image/png", size: 3, sha256: SHA },
    });
    expect(body).toMatchObject({ fileId: ALICE_FILE, deduped: true });
  });

  it("only lets the uploader complete an upload", async () => {
    await seedFile(OTHER_FILE, "alice", { status: "pending" });
    signIn("bob");
    expect((await call(complete, { params: { fileId: OTHER_FILE } })).status).toBe(404);
    signIn("alice");
    const { status, body } = await call(complete, { params: { fileId: OTHER_FILE } });
    expect(status).toBe(200);
    expect(body.status).toBe("ready");
  });
});

describe("file reads", () => {
  it("serves an unreferenced file only to its uploader", async () => {
    signIn("alice");
    expect((await read(ALICE_FILE)).status).toBe(200);
    signIn("bob");
    expect((await read(ALICE_FILE)).status).toBe(404);
    signIn("olivia");
    expect((await read(ALICE_FILE)).status).toBe(404);
    signIn(null);
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("lets the browser reuse a presigned redirect for less time than the URL is valid", async () => {
    Object.assign(env, {
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
    });
    signIn("alice");
    const { status, response } = await read(ALICE_FILE);
    expect(status).toBe(302);
    const location = new URL(response.headers.get("location")!);
    expect(Number(location.searchParams.get("X-Amz-Expires"))).toBe(900);
    expect(response.headers.get("cache-control")).toBe("private, max-age=300");
    expect(response.headers.get("content-security-policy")).toBe("sandbox");
  });

  it("serves a file to anyone who can view a page it was placed on", async () => {
    await seedPage(env, "team-page", {
      teamspaceId: "ts-open",
      snapshot: [imageBlock("b1", ALICE_FILE)],
    });
    await syncPageFileRefs("team-page", { blocks: [imageBlock("b1", ALICE_FILE)] }, alice);
    signIn("bob");
    const { status, response } = await read(ALICE_FILE);
    expect(status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private");
    signIn(null);
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("does not let someone grant themselves a file by pasting its url into their own page", async () => {
    await seedPage(env, "bob-private", { createdBy: "bob" });
    await syncPageFileRefs("bob-private", { blocks: [imageBlock("b1", ALICE_FILE)] });
    expect(await rows(env, "SELECT * FROM file_refs")).toEqual([]);
    signIn("bob");
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("trusts a reference written by someone who can already read the file", async () => {
    await seedPage(env, "team-page", { teamspaceId: "ts-open" });
    await seedPage(env, "alice-private", { createdBy: "alice" });
    await syncPageFileRefs("alice-private", { blocks: [imageBlock("b1", ALICE_FILE)] }, {
      id: "bob",
      role: "member",
    } as any);
    expect(await rows(env, "SELECT * FROM file_refs")).toEqual([]);
    await syncPageFileRefs("alice-private", { cover: { type: "file", fileId: ALICE_FILE } }, {
      id: "alice",
      role: "member",
    } as any);
    expect(await rows(env, "SELECT page_id, ref_type FROM file_refs")).toEqual([
      { page_id: "alice-private", ref_type: "cover" },
    ]);
  });

  it("drops references that are no longer in the page", async () => {
    await seedPage(env, "team-page", { teamspaceId: "ts-open" });
    await syncPageFileRefs("team-page", { blocks: [imageBlock("b1", ALICE_FILE)] }, alice);
    expect(await rows(env, "SELECT ref_id FROM file_refs")).toEqual([{ ref_id: "team-page:b1" }]);
    await syncPageFileRefs("team-page", { blocks: [] });
    expect(await rows(env, "SELECT * FROM file_refs")).toEqual([]);
    signIn("bob");
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("serves files on published pages to signed-out visitors", async () => {
    await seedPage(env, "published", { createdBy: "alice" });
    await seedShare(env, "published", "public", "", "view");
    await syncPageFileRefs("published", { icon: { type: "file", fileId: ALICE_FILE } }, alice);
    signIn(null);
    const { status, response } = await read(ALICE_FILE);
    expect(status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("public");
  });

  it("serves files attached to a database row the viewer can open", async () => {
    const prop = await seedFilesDatabase("db", "row");
    signIn("alice");
    expect((await attach("row", prop, [ALICE_FILE])).status).toBe(200);
    signIn("bob");
    expect((await read(ALICE_FILE)).status).toBe(200);
    expect(
      (
        await canReadFile({ id: "carol", role: "guest" } as any, {
          id: ALICE_FILE,
          uploadedBy: "alice",
        })
      ).allowed,
    ).toBe(false);
  });

  it("serves the workspace icon to every member", async () => {
    signIn("olivia");
    expect(
      (await call(patchWorkspace, { method: "PATCH", body: { iconFileId: ALICE_FILE } })).status,
    ).toBe(404);
    await seedFile(OTHER_FILE, "olivia");
    expect(
      (await call(patchWorkspace, { method: "PATCH", body: { iconFileId: OTHER_FILE } })).status,
    ).toBe(200);
    expect((await getWorkspace()).iconFileId).toBe(OTHER_FILE);
    signIn("bob");
    expect((await read(OTHER_FILE)).status).toBe(200);
  });

  it("carries file access over to a duplicated page", async () => {
    await seedPage(env, "team-page", {
      teamspaceId: "ts-open",
      snapshot: [imageBlock("b1", ALICE_FILE)],
    });
    await syncPageFileRefs("team-page", { blocks: [imageBlock("b1", ALICE_FILE)] }, alice);
    signIn("bob");
    const { status, body } = await call(duplicate, { params: { pageId: "team-page" } });
    expect(status).toBe(201);
    const refs = await rows<{ page_id: string; ref_id: string }>(
      env,
      "SELECT page_id, ref_id FROM file_refs ORDER BY page_id",
    );
    expect(refs).toContainEqual({ page_id: body.id, ref_id: `${body.id}:b1` });
  });
});

describe("planted file references", () => {
  beforeEach(async () => {
    await seedPage(env, "alice-private", {
      createdBy: "alice",
      snapshot: [imageBlock("b1", ALICE_FILE)],
    });
    await syncPageFileRefs("alice-private", { blocks: [imageBlock("b1", ALICE_FILE)] }, alice);
    signIn("bob");
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("will not store a file in a cell for someone who cannot read it", async () => {
    const prop = await seedFilesDatabase("bob-db", "bob-row");
    expect((await attach("bob-row", prop, [ALICE_FILE])).status).toBe(404);
    const bulk = await call(bulkUpdate, {
      params: { databaseId: "bob-db" },
      body: { pageIds: ["bob-row"], values: { [prop]: [ALICE_FILE] } },
    });
    expect(bulk.status).toBe(404);
    expect(await rows(env, "SELECT * FROM property_values WHERE property_id = ?", [prop])).toEqual(
      [],
    );
    expect(await rows(env, "SELECT * FROM file_refs WHERE page_id = 'bob-row'")).toEqual([]);
    expect((await read(ALICE_FILE)).status).toBe(404);
    await seedFile(OTHER_FILE, "bob");
    expect((await attach("bob-row", prop, [OTHER_FILE])).status).toBe(200);
    expect(await rows(env, "SELECT file_id FROM file_refs WHERE page_id = 'bob-row'")).toEqual([
      { file_id: OTHER_FILE },
    ]);
  });

  it("does not trust a cell value written without a reader behind it", async () => {
    const prop = await seedFilesDatabase("bob-db", "bob-row");
    const { setPropertyValues } = await import("@/server/db/queries/values");
    await setPropertyValues("bob-row", "bob-db", { [prop]: [ALICE_FILE] }, "bob");
    await setPropertyValues("bob-row", "bob-db", { [prop]: [ALICE_FILE] }, "system");
    expect(await rows(env, "SELECT * FROM file_refs WHERE page_id = 'bob-row'")).toEqual([]);
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("does not trust an image pasted into a teamspace page by someone who cannot read it", async () => {
    await seedPage(env, "bob-team", {
      teamspaceId: "ts-open",
      createdBy: "bob",
      snapshot: [imageBlock("x", ALICE_FILE)],
    });
    await env.DB.prepare(
      "INSERT INTO page_block_index (page_id, block_id, block_type, ref_file_id) VALUES ('bob-team', 'x', 'image', ?)",
    )
      .bind(ALICE_FILE)
      .run();
    await syncPageFileRefs("bob-team", { blocks: [imageBlock("x", ALICE_FILE)] });
    await claim("bob-team", "bob", [ALICE_FILE]);
    expect(await rows(env, "SELECT * FROM file_refs WHERE page_id = 'bob-team'")).toEqual([]);
    expect((await read(ALICE_FILE)).status).toBe(404);
    await seedShare(env, "bob-team", "public", "", "view");
    signIn(null);
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("trusts an image once someone who can read it places it", async () => {
    await seedPage(env, "team-page", {
      teamspaceId: "ts-open",
      snapshot: [imageBlock("x", ALICE_FILE)],
    });
    await claim("team-page", "alice", [ALICE_FILE]);
    expect(await rows(env, "SELECT ref_id FROM file_refs WHERE page_id = 'team-page'")).toEqual([
      { ref_id: "team-page:x" },
    ]);
    expect((await read(ALICE_FILE)).status).toBe(200);
  });
});

describe("files after their uploader is disabled", () => {
  const disableAlice = () =>
    env.DB.prepare(
      "UPDATE workspace_members SET status = 'removed', status_reason = 'removed_by_admin' WHERE user_id = 'alice'",
    ).run();

  it("keeps a file in a shared database cell readable", async () => {
    const prop = await seedFilesDatabase("db", "row");
    signIn("alice");
    expect((await attach("row", prop, [ALICE_FILE])).status).toBe(200);
    await disableAlice();
    signIn("bob");
    expect((await read(ALICE_FILE)).status).toBe(200);
    signIn("olivia");
    expect((await read(ALICE_FILE)).status).toBe(200);
  });

  it("keeps an image the uploader placed on a shared page readable", async () => {
    await seedPage(env, "team-page", {
      teamspaceId: "ts-open",
      snapshot: [imageBlock("x", ALICE_FILE)],
    });
    await claim("team-page", "alice", [ALICE_FILE]);
    await disableAlice();
    await syncPageFileRefs("team-page", { blocks: [imageBlock("x", ALICE_FILE)] });
    signIn("bob");
    expect((await read(ALICE_FILE)).status).toBe(200);
    signIn("olivia");
    expect((await read(ALICE_FILE)).status).toBe(200);
  });
});

describe("legacy file references", () => {
  const backfill = () => {
    const sql = readFileSync(
      resolve(__dirname, "../../drizzle/0002_file_refs_backfill.sql"),
      "utf8",
    );
    for (const statement of sql.split("--> statement-breakpoint"))
      if (statement.trim()) env.DB.sqlite.exec(statement);
  };

  it("indexes content that was placed before references were recorded", async () => {
    await seedFile(OTHER_FILE, "alice");
    const legacyCover = "01JDDDDDDDDDDDDDDDDDDDDDDD";
    await seedFile(legacyCover, "alice");
    await seedPage(env, "indexed", { teamspaceId: "ts-open" });
    await env.DB.prepare(
      "INSERT INTO page_block_index (page_id, block_id, block_type, ref_file_id) VALUES ('indexed', 'b1', 'image', ?)",
    )
      .bind(ALICE_FILE)
      .run();
    await seedPage(env, "snapshot-only", {
      teamspaceId: "ts-open",
      snapshot: [
        {
          id: "outer",
          type: "paragraph",
          children: [imageBlock("nested", OTHER_FILE)],
        },
      ],
    });
    await env.DB.prepare("UPDATE pages SET cover_json = ? WHERE id = 'snapshot-only'")
      .bind(JSON.stringify({ type: "file", fileId: legacyCover }))
      .run();
    await seedPage(env, "broken", { teamspaceId: "ts-open" });
    await env.DB.prepare(
      "UPDATE page_documents SET snapshot_json = '[{' WHERE page_id = 'broken'",
    ).run();
    const prop = await seedFilesDatabase("db", "row");
    await env.DB.prepare(
      "INSERT INTO property_values (page_id, property_id, value_json, updated_at) VALUES ('row', ?, ?, '2026')",
    )
      .bind(prop, JSON.stringify([ALICE_FILE, "not-a-file"]))
      .run();

    backfill();
    backfill();

    expect(
      await rows(env, "SELECT file_id, ref_type, ref_id FROM file_refs ORDER BY ref_id, ref_type"),
    ).toEqual([
      { file_id: ALICE_FILE, ref_type: "block", ref_id: "indexed:b1" },
      { file_id: ALICE_FILE, ref_type: "property", ref_id: `row:${prop}` },
      { file_id: legacyCover, ref_type: "cover", ref_id: "snapshot-only" },
      { file_id: OTHER_FILE, ref_type: "block", ref_id: "snapshot-only:nested" },
    ]);
    await syncPageFileRefs("snapshot-only", {
      blocks: [{ id: "outer", type: "paragraph", children: [imageBlock("nested", OTHER_FILE)] }],
      cover: { type: "file", fileId: legacyCover },
    });
    expect(await rows(env, "SELECT * FROM file_refs")).toHaveLength(4);
    signIn("bob");
    for (const id of [ALICE_FILE, OTHER_FILE, legacyCover])
      expect((await read(id)).status).toBe(200);
  });
});

describe("file references", () => {
  it("finds file ids in nested blocks and inline links", () => {
    expect(
      fileIdsInBlocks([
        imageBlock("b1", ALICE_FILE),
        {
          id: "b2",
          type: "paragraph",
          content: [{ type: "link", href: `/api/files/${OTHER_FILE}?v=thumb`, content: [] }],
          children: [{ id: "b3", type: "file", props: { fileId: ALICE_FILE } }],
        },
      ]),
    ).toEqual([
      { blockId: "b1", fileId: ALICE_FILE },
      { blockId: "b2", fileId: OTHER_FILE },
      { blockId: "b3", fileId: ALICE_FILE },
    ]);
  });

  it("never garbage-collects a ready file just because nothing indexed it", async () => {
    await seedFile(OTHER_FILE, "alice", { status: "pending", createdAt: "2020-01-01" });
    await env.DB.prepare("UPDATE files SET created_at = '2020-01-01' WHERE id = ?")
      .bind(ALICE_FILE)
      .run();
    expect(await unreferencedFiles()).toEqual([OTHER_FILE]);
  });
});
