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

const { resolvePagePermission } = await import("@/server/permissions");
const { listGuests } = await import("@/server/tenancy/invites");
const { createNotification, listNotifications } = await import("@/server/db/queries/notifications");
const { createComment } = await import("@/server/db/queries/comments");
const { POST: movePage } = await import("@app/api/pages/[pageId]/move/route");

let env: TestEnv;
let sent: { body: any }[];
const user = (id: string, role: "owner" | "admin" | "member" | "guest" = "member") =>
  ({ id, role }) as any;

beforeEach(async () => {
  env = installTestEnv();
  sent = [];
  env.JOBS.send = (async (body: unknown) => {
    sent.push({ body });
  }) as any;
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "ada", "admin");
  await seedUser(env, "olive", "owner");
  await seedUser(env, "gus", "guest");
  await seedTeamspace(env, "ts-open");
  await seedPage(env, "secret", { createdBy: "alice", title: "Alice's salary plan" });
});

describe("guest list", () => {
  it("does not name private pages the admin cannot open", async () => {
    await seedShare(env, "secret", "user", "gus", "view");
    await seedPage(env, "team-page", { teamspaceId: "ts-open", createdBy: "alice", title: "Docs" });
    await seedShare(env, "team-page", "user", "gus", "view");

    const forAdmin = await listGuests("ws-default", user("ada", "admin"));
    expect(forAdmin[0]!.pages.map((p) => p.title)).toEqual(["Docs"]);
    const forOwner = await listGuests("ws-default", user("olive", "owner"));
    expect(forOwner[0]!.pages.map((p) => p.title)).toEqual(["Docs"]);
    const forAlice = await listGuests("ws-default", user("alice"));
    expect(forAlice[0]!.pages.map((p) => p.title).sort()).toEqual(["Alice's salary plan", "Docs"]);
  });
});

describe("notifications about pages", () => {
  it("are not created for someone who cannot open the page", async () => {
    // An owner or admin is the fallback recipient of form responses; a private database
    // belongs to its creator alone.
    expect(
      await createNotification({
        userId: "ada",
        kind: "form_submission",
        payload: { title: "Salary survey" },
        pageId: "secret",
      }),
    ).toBeNull();
    expect(
      await createNotification({
        userId: "alice",
        kind: "form_submission",
        payload: { title: "Salary survey" },
        pageId: "secret",
      }),
    ).toBeTruthy();
  });

  it("still reach people who are asking for access", async () => {
    expect(
      await createNotification({
        userId: "alice",
        kind: "access_request",
        payload: { snippet: "Bob asked" },
        pageId: "secret",
        actorId: "bob",
      }),
    ).toBeTruthy();
  });

  it("drop the quoted text once access is gone", async () => {
    await seedShare(env, "secret", "user", "bob", "comment");
    await createNotification({
      userId: "bob",
      kind: "mention",
      payload: { snippet: "bonus is 40k", commentId: "c1" },
      pageId: "secret",
      actorId: "alice",
    });
    let [shown] = await listNotifications("bob", "ws-default");
    expect(shown!.page_title).toBe("Alice's salary plan");
    expect(shown!.payload_json).toContain("bonus is 40k");

    await env.DB.prepare("DELETE FROM page_shares WHERE page_id = 'secret'").run();
    const { bumpPermissionVersion } = await import("@/server/permissions");
    await bumpPermissionVersion();
    [shown] = await listNotifications("bob", "ws-default");
    expect(shown!.page_title).toBeNull();
    expect(shown!.payload_json).not.toContain("bonus is 40k");
    expect(JSON.parse(shown!.payload_json as string).commentId).toBe("c1");
  });

  it("are not sent as comment replies to thread participants who lost access", async () => {
    await seedShare(env, "secret", "user", "bob", "comment");
    const first = await createComment({
      pageId: "secret",
      authorId: "bob",
      body: [{ type: "text", text: "question" }],
    });
    await env.DB.prepare("DELETE FROM page_shares WHERE page_id = 'secret'").run();
    const { bumpPermissionVersion } = await import("@/server/permissions");
    await bumpPermissionVersion();
    sent.length = 0;
    await createComment({
      pageId: "secret",
      threadId: first.threadId,
      authorId: "alice",
      body: [{ type: "text", text: "answer: 40k" }],
    });
    expect(sent.filter((j) => j.body.type === "notify" && j.body.userId === "bob")).toEqual([]);
  });
});

describe("moving someone else's page into Private", () => {
  it("hands the page to the person who moved it, so they keep it", async () => {
    await seedPage(env, "team-page", { teamspaceId: "ts-open", createdBy: "alice" });
    signIn("olive");
    const res = await call(movePage, {
      params: { pageId: "team-page" },
      body: { parentType: "workspace_private", parentId: null },
    });
    expect(res.status).toBe(200);
    expect(await resolvePagePermission(user("olive", "owner"), "team-page")).toBe("full");
    expect(await resolvePagePermission(user("alice"), "team-page")).toBe("none");
    const [row] = await rows<{ created_by: string }>(
      env,
      "SELECT created_by FROM pages WHERE id = 'team-page'",
    );
    expect(row!.created_by).toBe("olive");
  });
});

describe("Home: edited by teammates", () => {
  it("looks past other people's private edits instead of coming up empty", async () => {
    const { teammateEdits } = await import("@/server/db/queries/pages");
    for (let i = 0; i < 40; i++) {
      await seedPage(env, `p-${i}`, { createdBy: "alice", title: `Private ${i}` });
      await env.DB.prepare(
        "UPDATE pages SET last_edited_by = 'alice', last_edited_at = ? WHERE id = ?",
      )
        .bind(`2026-03-02T10:${String(i).padStart(2, "0")}:00.000Z`, `p-${i}`)
        .run();
    }
    await seedPage(env, "team-doc", { teamspaceId: "ts-open", createdBy: "alice" });
    await env.DB.prepare(
      "UPDATE pages SET last_edited_by = 'alice', last_edited_at = '2026-03-01T09:00:00.000Z' WHERE id = 'team-doc'",
    ).run();
    expect((await teammateEdits("bob", "ws-default", 6)).map((r) => r.id)).toEqual(["team-doc"]);
    expect((await teammateEdits("olive", "ws-default", 6)).map((r) => r.id)).toEqual(["team-doc"]);
  });
});

describe("marking notifications read", () => {
  it("treats an empty list as nothing, not everything", async () => {
    const { POST: markRead } = await import("@app/api/notifications/read/route");
    await seedPage(env, "team-x", { teamspaceId: "ts-open", createdBy: "alice" });
    await createNotification({ userId: "bob", kind: "mention", payload: {}, pageId: "team-x" });
    signIn("bob");
    await call(markRead, { body: { ids: [] } });
    expect((await listNotifications("bob", "ws-default", true)).length).toBe(1);
    await call(markRead, { body: {} });
    expect((await listNotifications("bob", "ws-default", true)).length).toBe(0);
  });
});

describe("pages in Trash", () => {
  it("refuse edits through the API and open read-only over the socket", async () => {
    const { PATCH } = await import("@app/api/pages/[pageId]/route");
    const { PUT } = await import("@app/api/pages/[pageId]/document/route");
    const { admitPageSocket } = await import("@/server/ws");
    await seedPage(env, "gone", { createdBy: "alice", archived: true });
    await seedPage(env, "live", { createdBy: "alice" });
    signIn("alice");
    expect((await call(PATCH, { params: { pageId: "gone" }, body: { title: "x" } })).status).toBe(
      409,
    );
    expect((await call(PUT, { params: { pageId: "gone" }, body: { blocks: [] } })).status).toBe(
      409,
    );
    expect((await call(PATCH, { params: { pageId: "live" }, body: { title: "x" } })).status).toBe(
      200,
    );
    expect(await admitPageSocket({ id: "alice" }, "gone")).toMatchObject({
      ok: true,
      readOnly: true,
    });
    expect(await admitPageSocket({ id: "alice" }, "live")).toMatchObject({
      ok: true,
      readOnly: false,
    });
  });
});
