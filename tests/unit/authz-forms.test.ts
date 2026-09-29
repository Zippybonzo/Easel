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
  ])("rejects the redirect %s", async (redirectUrl) => {
    const res = await patch({ confirmationType: "redirect", redirectUrl });
    expect(res.status).toBe(400);
    expect((await loadForm(viewId)).settings.redirectUrl).toBeUndefined();
  });

  it("accepts http(s) redirects and clearing the field", async () => {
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
