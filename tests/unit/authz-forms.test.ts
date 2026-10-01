import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createView } = await import("@/server/db/queries/views");
const { createRow } = await import("@/server/db/queries/row-writes");
const { submitForm, loadForm } = await import("@/server/db/queries/forms");
const { PATCH: patchForm } = await import("@app/api/forms/[viewId]/route");
const { GET: responsesCsv } = await import("@app/api/forms/[viewId]/responses.csv/route");
const { GET: readFile } = await import("@app/api/files/[fileId]/route");

let env: TestEnv;
let databaseId: string;
let viewId: string;

const patch = (settings: Record<string, unknown>) =>
  call(patchForm, { method: "PATCH", params: { viewId }, body: { settings } });

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open");
  databaseId = (
    await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Requests",
      actorId: "alice",
    })
  ).databaseId;
  viewId = (await createView({ databaseId, layout: "form", actorId: "alice", name: "Intake" })).id;
  signIn("alice");
});

describe("form settings", () => {
  it.each([
    "javascript:alert(document.cookie)",
    "data:text/html,<script>1</script>",
    "//evil.test",
    "http://example.com/thanks",
  ])("rejects the redirect %s", async (redirectUrl) => {
    const res = await patch({ confirmationType: "redirect", redirectUrl });
    expect(res.status).toBe(400);
    expect((await loadForm(viewId)).settings.redirectUrl).toBeUndefined();
  });

  it("accepts https redirects and clearing the field", async () => {
    expect(
      (await patch({ confirmationType: "redirect", redirectUrl: "https://example.com/thanks" }))
        .status,
    ).toBe(200);
    expect((await loadForm(viewId)).settings.redirectUrl).toBe("https://example.com/thanks");
    expect((await patch({ redirectUrl: "" })).status).toBe(200);
  });

  it("rejects unknown or mistyped settings", async () => {
    expect((await patch({ isAdmin: true })).status).toBe(400);
    expect((await patch({ accepting: "yes" })).status).toBe(400);
    expect((await patch({ responseLimit: -1 })).status).toBe(400);
    expect((await patch({ closesAt: "tomorrow" })).status).toBe(400);
  });

  it("accepts what the form builder sends", async () => {
    for (const settings of [
      { title: "Intake" },
      { submitLabel: "Send" },
      { closesAt: null },
      { closesAt: "2026-05-01T09:00:00.000Z" },
      { responseLimit: null },
      { responseLimit: 25 },
      { submitterPropertyId: "" },
      { accepting: false, requireLogin: true, onePerUser: true, notifyDiscord: true },
    ])
      expect((await patch(settings)).status).toBe(200);
  });

  it("only records responders in a person property of this database", async () => {
    const titleId = (await loadForm(viewId)).properties.find((p) => p.type === "title")!.id;
    expect((await patch({ submitterPropertyId: titleId })).status).toBe(400);
    const person = await createProperty({
      databaseId,
      name: "By",
      type: "person",
      actorId: "alice",
    });
    expect((await patch({ submitterPropertyId: person.id })).status).toBe(200);
    expect((await patch({ hiddenDefaults: { "not-a-property": 1 } })).status).toBe(400);
  });

  it("needs edit rights on the database", async () => {
    await seedUser(env, "gus", "guest");
    signIn("gus");
    expect((await patch({ title: "x" })).status).toBe(404);
  });
});

describe("form values that point at other pages and files", () => {
  const secretFile = "01JSSSSSSSSSSSSSSSSSSSSSSS";
  const bobFile = "01JBBBBBBBBBBBBBBBBBBBBBBB";
  let privateDb: string;
  let secret: string;
  let relation: string;
  let files: string;

  const seedFile = (id: string, uploadedBy: string) =>
    env.DB.prepare(
      "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, created_at, updated_at, workspace_id) VALUES (?, ?, 'f.png', 'image/png', 3, ?, ?, 'ready', '2026', '2026', 'ws-default')",
    )
      .bind(id, `uploads/${id}/f.png`, `sha-${id}`, uploadedBy)
      .run();

  const setQuestions = (propertyIds: string[]) =>
    env.DB.prepare("UPDATE forms SET document_json = ? WHERE view_id = ?")
      .bind(
        JSON.stringify(
          propertyIds.map((propertyId, i) => ({
            id: `q${i}`,
            type: "question",
            props: { propertyId },
            content: [],
            children: [],
          })),
        ),
        viewId,
      )
      .run();

  beforeEach(async () => {
    privateDb = (
      await createDatabase({
        parentType: "workspace_private",
        workspaceId: "ws-default",
        parentId: null,
        title: "Alice private",
        actorId: "alice",
      })
    ).databaseId;
    secret = (await createRow({ databaseId: privateDb, actorId: "alice", title: "Secret row" })).id;
    relation = (
      await createProperty({
        databaseId,
        name: "Link",
        type: "relation",
        config: { targetDatabaseId: privateDb },
        actorId: "alice",
      })
    ).id;
    files = (
      await createProperty({
        databaseId,
        name: "Files",
        type: "files",
        config: {},
        actorId: "alice",
      })
    ).id;
    await seedFile(secretFile, "alice");
    await seedFile(bobFile, "bob");
  });

  it("will not save hidden defaults that link to pages the editor cannot see", async () => {
    signIn("bob");
    expect((await patch({ hiddenDefaults: { [relation]: [secret] } })).status).toBe(404);
    expect((await patch({ hiddenDefaults: { [files]: [secretFile] } })).status).toBe(404);
    expect((await loadForm(viewId)).settings.hiddenDefaults).toBeUndefined();
    signIn("alice");
    expect((await patch({ hiddenDefaults: { [relation]: [secret] } })).status).toBe(200);
  });

  it("will not save hidden defaults that point outside the relation's database", async () => {
    const stray = (await createRow({ databaseId, actorId: "alice", title: "Stray" })).id;
    expect((await patch({ hiddenDefaults: { [relation]: [stray] } })).status).toBe(404);
  });

  it("refuses stored hidden defaults that point outside the relation's database", async () => {
    const stray = (await createRow({ databaseId, actorId: "alice", title: "Stray" })).id;
    const form = await loadForm(viewId);
    await env.DB.prepare("UPDATE forms SET settings_json = ? WHERE view_id = ?")
      .bind(
        JSON.stringify({
          ...form.settings,
          accepting: true,
          hiddenDefaults: { [relation]: [stray] },
        }),
        viewId,
      )
      .run();
    await expect(
      submitForm({ token: form.publicToken, answers: {}, userId: "bob" }),
    ).rejects.toThrow();
    expect(await rowsLinked()).toEqual([]);
  });

  it("ignores answers for questions a form cannot ask", async () => {
    await setQuestions([relation]);
    const form = await loadForm(viewId);
    await submitForm({ token: form.publicToken, answers: { [relation]: [secret] }, userId: "bob" });
    expect(await rowsLinked()).toEqual([]);
  });

  it("only accepts uploaded files the responder can read", async () => {
    await setQuestions([files]);
    await patch({ requireLogin: true });
    const form = await loadForm(viewId);
    await expect(
      submitForm({ token: form.publicToken, answers: { [files]: [secretFile] }, userId: "bob" }),
    ).rejects.toThrow();
    const { pageId } = await submitForm({
      token: form.publicToken,
      answers: { [files]: [bobFile] },
      userId: "bob",
    });
    const refs = await env.DB.prepare("SELECT file_id, page_id FROM file_refs").all();
    expect(refs.results).toEqual([{ file_id: bobFile, page_id: pageId }]);
  });

  const rowsLinked = async () =>
    (await env.DB.prepare("SELECT from_page_id, to_page_id FROM relations").all()).results;
});

describe("images in a form", () => {
  const image = "01JMMMMMMMMMMMMMMMMMMMMMMM";
  const secret = "01JQQQQQQQQQQQQQQQQQQQQQQQ";

  const seedImage = async (id: string) => {
    await env.DB.prepare(
      "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, created_at, updated_at, workspace_id) VALUES (?, ?, 'a.png', 'image/png', 3, ?, 'alice', 'ready', '2026', '2026', 'ws-default')",
    )
      .bind(id, `ws/ws-default/uploads/${id}/a.png`, `sha-${id}`)
      .run();
    env.objects.set(`ws/ws-default/uploads/${id}/a.png`, new Uint8Array([1, 2, 3]));
  };

  const showImages = (...fileIds: string[]) =>
    call(patchForm, {
      method: "PATCH",
      params: { viewId },
      body: {
        document: fileIds.map((fileId, i) => ({
          id: `img${i}`,
          type: "image",
          props: { url: `/api/files/${fileId}` },
          children: [],
        })),
      },
    });

  const statusFor = async (userId: string | null, fileId: string) => {
    signIn(userId);
    const { status } = await call(readFile, { params: { fileId } });
    signIn("alice");
    return status;
  };

  beforeEach(async () => {
    await seedImage(image);
    await seedImage(secret);
    await seedUser(env, "gus", "guest");
  });

  it("are readable by everyone who can open the form", async () => {
    expect(await statusFor(null, image)).toBe(404);
    expect(await statusFor("bob", image)).toBe(404);
    expect((await showImages(image)).status).toBe(200);
    expect(await statusFor(null, image)).toBe(200);
    expect(await statusFor("bob", image)).toBe(200);

    await patch({ requireLogin: true });
    expect(await statusFor(null, image)).toBe(404);
    expect(await statusFor("gus", image)).toBe(404);
    expect(await statusFor("bob", image)).toBe(200);
  });

  it("stop being readable once taken out of the form", async () => {
    await showImages(image);
    expect(await statusFor(null, image)).toBe(200);
    await showImages();
    expect(await statusFor(null, image)).toBe(404);
  });

  it("only count when the editor could read them", async () => {
    signIn("bob");
    expect((await showImages(secret)).status).toBe(200);
    expect(await statusFor(null, secret)).toBe(404);
    expect(await statusFor("bob", secret)).toBe(404);
  });
});

describe("responses export", () => {
  it("contains only rows submitted through that form", async () => {
    await createRow({ databaseId, actorId: "alice", title: "Internal planning row" });
    const titleId = (await loadForm(viewId)).properties.find((p) => p.type === "title")!.id;
    const form = await loadForm(viewId);
    await env.DB.prepare("UPDATE forms SET document_json = ? WHERE view_id = ?")
      .bind(
        JSON.stringify([
          { id: "q1", type: "question", props: { propertyId: titleId }, content: [], children: [] },
        ]),
        viewId,
      )
      .run();
    await submitForm({
      token: form.publicToken,
      answers: { [titleId]: [{ type: "text", text: "Submitted request", styles: {} }] },
      userId: "bob",
    });
    const otherView = (await createView({ databaseId, layout: "form", actorId: "alice" })).id;
    const other = await loadForm(otherView);
    await submitForm({ token: other.publicToken, answers: {}, userId: "bob" });

    const { status, body } = await call(responsesCsv, { params: { viewId } });
    expect(status).toBe(200);
    expect(body).toContain("Submitted request");
    expect(body).not.toContain("Internal planning row");
    expect(String(body).trim().split("\r\n")).toHaveLength(2);
  });
});
