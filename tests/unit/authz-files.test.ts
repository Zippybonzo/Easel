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
const { syncPageFileRefs, unreferencedFiles, fileIdsInBlocks, canReadFile } = await import(
  "@/server/files"
);
const { getWorkspace } = await import("@/server/db/queries/workspace");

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
    "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, created_at, updated_at) VALUES (?, ?, 'file.png', 'image/png', 3, ?, ?, ?, ?, ?)",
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

  it("serves a file to anyone who can view a page it was placed on", async () => {
    await seedPage(env, "team-page", {
      teamspaceId: "ts-open",
      snapshot: [imageBlock("b1", ALICE_FILE)],
    });
    await syncPageFileRefs("team-page", { blocks: [imageBlock("b1", ALICE_FILE)] });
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
    await syncPageFileRefs("team-page", { blocks: [imageBlock("b1", ALICE_FILE)] });
    expect(await rows(env, "SELECT ref_id FROM file_refs")).toEqual([{ ref_id: "team-page:b1" }]);
    await syncPageFileRefs("team-page", { blocks: [] });
    expect(await rows(env, "SELECT * FROM file_refs")).toEqual([]);
    signIn("bob");
    expect((await read(ALICE_FILE)).status).toBe(404);
  });

  it("serves files on published pages to signed-out visitors", async () => {
    await seedPage(env, "published", { createdBy: "alice" });
    await seedShare(env, "published", "public", "", "view");
    await syncPageFileRefs("published", { icon: { type: "file", fileId: ALICE_FILE } });
    signIn(null);
    const { status, response } = await read(ALICE_FILE);
    expect(status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("public");
  });

  it("serves files attached to a database row the viewer can open", async () => {
    await seedPage(env, "db", { teamspaceId: "ts-open", kind: "database" });
    await seedPage(env, "row", {
      parentType: "database",
      parentId: "db",
      databaseId: "db",
      teamspaceId: "ts-open",
    });
    await env.DB.prepare(
      "INSERT INTO properties (id, database_id, name, type, config_json, created_at, updated_at) VALUES ('p-files', 'db', 'Files', 'files', '{}', '2026', '2026')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO property_values (page_id, property_id, value_json, updated_at) VALUES ('row', 'p-files', ?, '2026')",
    )
      .bind(JSON.stringify([ALICE_FILE]))
      .run();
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
    await syncPageFileRefs("team-page", { blocks: [imageBlock("b1", ALICE_FILE)] });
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
