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
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const {
  accessApprovers,
  noAccessState,
  requestAccess,
  resolveAccessRequest,
  setShare,
  shareScope,
} = await import("@/server/db/queries/shares");
const { createNotification, listNotifications } = await import("@/server/db/queries/notifications");
const { handleJob } = await import("@/server/queue/handlers");
const { bumpPermissionVersion } = await import("@/server/permissions");
const { localClear } = await import("@/server/cache/local");
const pageRequests = await import("@app/api/pages/[pageId]/access-requests/route");
const requestRoute = await import("@app/api/access-requests/[requestId]/route");
const sharesRoute = await import("@app/api/pages/[pageId]/shares/route");
const joinRoute = await import("@app/api/teamspaces/[teamspaceId]/join/route");

let env: TestEnv;
let sent: { body: any; delaySeconds?: number }[];

const notifyJobs = (kind: string) =>
  sent.filter((j) => j.body.type === "notify" && j.body.kind === kind);
const told = (kind = "access_request") => notifyJobs(kind).map((j) => j.body.userId as string);
const deliver = async (kind: string) => {
  for (const job of notifyJobs(kind)) await handleJob(job.body);
  sent = sent.filter((j) => !(j.body.type === "notify" && j.body.kind === kind));
};
const inbox = (userId: string, kind = "access_request") =>
  rows<{ user_id: string; page_id: string | null; payload_json: string }>(
    env,
    "SELECT user_id, page_id, payload_json FROM notifications WHERE user_id = ? AND kind = ?",
    [userId, kind],
  );
const levelChanged = async () => {
  await bumpPermissionVersion();
  localClear();
};

beforeEach(async () => {
  env = installTestEnv();
  sent = [];
  env.JOBS.send = (async (body: unknown, options?: { delaySeconds?: number }) => {
    sent.push({ body, delaySeconds: options?.delaySeconds });
  }) as any;
  await seedUser(env, "olive", "owner");
  await seedUser(env, "ada", "admin");
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "kit");
  await seedUser(env, "gus", "guest");
  await seedUser(env, "tess");
  await seedTeamspace(env, "ts-open", { members: { tess: "owner" } });
  await seedTeamspace(env, "ts-private", { access: "private" });
  // Alice's private page, with a private sub-page.
  await seedPage(env, "secret", { createdBy: "alice", title: "Alice's salary plan" });
  await seedPage(env, "secret-child", {
    parentType: "page",
    parentId: "secret",
    createdBy: "alice",
    title: "Bonus table",
  });
  await seedPage(env, "team-page", { teamspaceId: "ts-open", createdBy: "bob", title: "Roadmap" });
  await seedPage(env, "hidden", { teamspaceId: "ts-private", createdBy: null, title: "Hidden" });
});

describe("who approves a request", () => {
  it("is the private owner of a private page, never workspace owners or admins", async () => {
    expect(await accessApprovers("secret", "kit")).toEqual(["alice"]);
    expect(await accessApprovers("secret-child", "kit")).toEqual(["alice"]);
  });

  it("includes people the private page is shared with in full, and only in full", async () => {
    await seedShare(env, "secret", "user", "bob", "full");
    await seedShare(env, "secret", "user", "ada", "edit");
    await seedShare(env, "secret", "user", "gus", "full"); // a guest is capped at edit
    expect(await accessApprovers("secret", "kit")).toEqual(["alice", "bob"]);
  });

  it("drops a private owner who has left the workspace", async () => {
    await env.DB.prepare(
      "UPDATE workspace_members SET status = 'removed' WHERE user_id = 'alice'",
    ).run();
    localClear();
    expect(await accessApprovers("secret", "kit")).toEqual([]);
  });

  it("asks a teamspace's owners before the workspace's owners and admins", async () => {
    expect(await accessApprovers("team-page", "kit")).toEqual(["tess"]);
    await env.DB.prepare("DELETE FROM teamspace_members WHERE teamspace_id = 'ts-open'").run();
    expect(await accessApprovers("team-page", "kit")).toEqual(["ada", "olive"]);
  });

  it("leaves out admins who can't open a private teamspace", async () => {
    expect(await accessApprovers("hidden", "kit")).toEqual(["ada", "olive"]);
    await env.DB.prepare(
      "UPDATE workspace SET settings_json = json_set(settings_json, '$.adminsSeePrivateTeamspaces', json('false'))",
    ).run();
    localClear();
    expect(await accessApprovers("hidden", "kit")).toEqual(["olive"]);
  });

  it("never includes the person asking", async () => {
    await seedShare(env, "secret", "user", "kit", "full");
    expect(await accessApprovers("secret", "kit")).toEqual(["alice"]);
  });
});

describe("asking for a page", () => {
  it("notifies only the people who can approve it", async () => {
    const res = await requestAccess("secret", "kit", "  need it for payroll  ");
    expect(res.status).toBe("pending");
    expect(told()).toEqual(["alice"]);
    expect(notifyJobs("access_request")[0]!.body).toMatchObject({
      pageId: "secret",
      actorId: "kit",
      payload: { message: "need it for payroll" },
    });
    await deliver("access_request");
    expect((await inbox("alice")).length).toBe(1);
    expect(await inbox("olive")).toEqual([]);
    expect(await inbox("ada")).toEqual([]);
  });

  it("says so plainly when nobody can approve, and records nothing", async () => {
    await env.DB.prepare(
      "UPDATE workspace_members SET status = 'removed' WHERE user_id = 'alice'",
    ).run();
    localClear();
    expect(await requestAccess("secret", "kit")).toEqual({ status: "no_approvers" });
    expect(await rows(env, "SELECT * FROM access_requests")).toEqual([]);
    expect(told()).toEqual([]);
  });

  it("keeps one request per person and page, and asks each approver at most once a day", async () => {
    const first = await requestAccess("secret", "kit");
    await deliver("access_request");
    const again = await requestAccess("secret", "kit", "please?");
    await deliver("access_request");
    expect(again).toMatchObject({ status: "pending", requestId: (first as any).requestId });
    expect(await rows(env, "SELECT status, message FROM access_requests")).toEqual([
      { status: "pending", message: "please?" },
    ]);
    expect((await inbox("alice")).length).toBe(1);

    // Denied, then asked again: pending again, and the approver hears it, because their old
    // item was dealt with.
    await resolveAccessRequest((first as any).requestId, "denied", "edit", "alice");
    expect((await noAccessState({ id: "kit" } as any, "secret"))?.request?.status).toBe("denied");
    await requestAccess("secret", "kit");
    await deliver("access_request");
    expect(await rows(env, "SELECT status FROM access_requests")).toEqual([{ status: "pending" }]);
    expect((await inbox("alice")).length).toBe(2);

    // Asking again while it is still waiting stays quiet for a day, then reaches them again.
    await requestAccess("secret", "kit");
    await deliver("access_request");
    expect((await inbox("alice")).length).toBe(2);
    await env.DB.prepare("UPDATE jobs_dedup SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    await requestAccess("secret", "kit");
    await deliver("access_request");
    expect((await inbox("alice")).length).toBe(3);
  });

  it("is refused for someone who can already open the page, a non-member, or a trashed page", async () => {
    await expect(requestAccess("team-page", "kit")).rejects.toMatchObject({ status: 409 });
    await seedWorkspace(env, "ws-b");
    await seedUser(env, "bea", "member", { workspaceId: "ws-b" });
    await expect(requestAccess("secret", "bea")).rejects.toMatchObject({ status: 404 });
    await expect(requestAccess("missing", "kit")).rejects.toMatchObject({ status: 404 });
    await env.DB.prepare("UPDATE pages SET archived = 1 WHERE id = 'secret'").run();
    await expect(requestAccess("secret", "kit")).rejects.toMatchObject({ status: 404 });
    expect(await rows(env, "SELECT * FROM access_requests")).toEqual([]);
  });

  it("lets a guest ask", async () => {
    expect((await requestAccess("secret", "gus")).status).toBe("pending");
    expect(told()).toEqual(["alice"]);
  });

  it("does not reach an approver who lost full access before it went out", async () => {
    await seedShare(env, "secret", "user", "bob", "full");
    await requestAccess("secret", "kit");
    await env.DB.prepare("UPDATE page_shares SET role = 'view' WHERE subject_id = 'bob'").run();
    await levelChanged();
    await deliver("access_request");
    expect(await inbox("bob")).toEqual([]);
    expect((await inbox("alice")).length).toBe(1);
  });
});

describe("answering a request", () => {
  let requestId: string;
  beforeEach(async () => {
    requestId = ((await requestAccess("secret", "kit", "hi")) as any).requestId;
    sent = [];
  });

  it("is only for people with full access to the page", async () => {
    await expect(resolveAccessRequest(requestId, "granted", "edit", "olive")).rejects.toMatchObject(
      { status: 404 },
    );
    await seedShare(env, "secret", "user", "bob", "edit");
    await levelChanged();
    await expect(resolveAccessRequest(requestId, "granted", "edit", "bob")).rejects.toMatchObject({
      status: 403,
    });
    expect(await rows(env, "SELECT * FROM page_shares WHERE subject_id = 'kit'")).toEqual([]);
  });

  it("shares the page with the chosen role and tells the requester after a moment", async () => {
    const res = await resolveAccessRequest(requestId, "granted", "comment", "alice");
    expect(res).toEqual({ status: "granted", role: "comment", alreadyHadAccess: false });
    expect(
      await rows(
        env,
        "SELECT role FROM page_shares WHERE page_id = 'secret' AND subject_id = 'kit'",
      ),
    ).toEqual([{ role: "comment" }]);
    expect(notifyJobs("page_shared")).toEqual([]);
    expect(notifyJobs("access_granted")[0]).toMatchObject({
      body: { userId: "kit", actorId: "alice", payload: { role: "comment", requestId } },
      delaySeconds: 30,
    });
    await levelChanged();
    await deliver("access_granted");
    expect((await inbox("kit", "access_granted")).length).toBe(1);
  });

  it("can be undone before the requester hears about it", async () => {
    await resolveAccessRequest(requestId, "granted", "edit", "alice");
    await resolveAccessRequest(requestId, "pending", "edit", "alice");
    expect(await rows(env, "SELECT * FROM page_shares WHERE subject_id = 'kit'")).toEqual([]);
    expect(await rows(env, "SELECT status FROM access_requests")).toEqual([{ status: "pending" }]);
    await levelChanged();
    await deliver("access_granted");
    expect(await inbox("kit", "access_granted")).toEqual([]);
  });

  it("gives a guest at most Can edit", async () => {
    const guestRequest = ((await requestAccess("secret", "gus")) as any).requestId;
    const res = await resolveAccessRequest(guestRequest, "granted", "full", "alice");
    expect(res.role).toBe("edit");
  });

  it("never lowers access the requester gained in the meantime", async () => {
    await seedShare(env, "secret", "user", "kit", "edit");
    await levelChanged();
    const res = await resolveAccessRequest(requestId, "granted", "view", "alice");
    expect(res.alreadyHadAccess).toBe(true);
    expect(await rows(env, "SELECT role FROM page_shares WHERE subject_id = 'kit'")).toEqual([
      { role: "edit" },
    ]);
    expect(notifyJobs("access_granted")).toEqual([]);
  });

  it("is answered by sharing the page with them directly", async () => {
    await setShare("secret", "user", "kit", "view", "alice");
    expect(await rows(env, "SELECT status FROM access_requests")).toEqual([{ status: "granted" }]);
  });

  it("marks the approver's own inbox item read, wherever they answered", async () => {
    await requestAccess("secret", "kit");
    await deliver("access_request");
    expect(
      (await rows(env, "SELECT read_at FROM notifications WHERE user_id = 'alice'"))[0],
    ).toEqual({ read_at: null });
    await resolveAccessRequest(requestId, "granted", "edit", "alice");
    const [note] = await rows<{ read_at: string | null }>(
      env,
      "SELECT read_at FROM notifications WHERE user_id = 'alice'",
    );
    expect(note!.read_at).not.toBeNull();
  });

  it("lets an approval stand over a late Deny from someone with a stale list", async () => {
    await resolveAccessRequest(requestId, "granted", "edit", "alice");
    await seedShare(env, "secret", "user", "bob", "full");
    await levelChanged();
    const late = await resolveAccessRequest(requestId, "denied", "edit", "bob");
    expect(late).toMatchObject({ status: "granted", alreadyAnswered: true });
    expect(await rows(env, "SELECT status FROM access_requests")).toEqual([{ status: "granted" }]);
    expect(await rows(env, "SELECT role FROM page_shares WHERE subject_id = 'kit'")).toEqual([
      { role: "edit" },
    ]);
  });

  it("undoes only the answer it gave", async () => {
    await resolveAccessRequest(requestId, "denied", "edit", "alice");
    await resolveAccessRequest(requestId, "granted", "view", "alice");
    // Undoing the earlier Deny must not take back the approval that replaced it.
    const stale = await resolveAccessRequest(requestId, "pending", "edit", "alice", "denied");
    expect(stale).toMatchObject({ status: "granted", alreadyAnswered: true });
    expect(await rows(env, "SELECT role FROM page_shares WHERE subject_id = 'kit'")).toEqual([
      { role: "view" },
    ]);
    const undone = await resolveAccessRequest(requestId, "pending", "edit", "alice", "granted");
    expect(undone).toEqual({ status: "pending", role: null });
    expect(await rows(env, "SELECT * FROM page_shares WHERE subject_id = 'kit'")).toEqual([]);
  });

  it("clears the item for every approver, and brings it back on Undo", async () => {
    await seedShare(env, "secret", "user", "bob", "full");
    await levelChanged();
    await requestAccess("secret", "kit");
    await deliver("access_request");
    const unread = async () =>
      (
        await rows<{ user_id: string; read_at: string | null }>(
          env,
          "SELECT user_id, read_at FROM notifications WHERE kind = 'access_request' ORDER BY user_id",
        )
      ).map((n) => [n.user_id, n.read_at === null]);
    expect(await unread()).toEqual([
      ["alice", true],
      ["bob", true],
    ]);
    await resolveAccessRequest(requestId, "denied", "edit", "alice");
    expect(await unread()).toEqual([
      ["alice", false],
      ["bob", false],
    ]);
    await resolveAccessRequest(requestId, "pending", "edit", "alice", "denied");
    expect(await unread()).toEqual([
      ["alice", true],
      ["bob", true],
    ]);
  });

  it("denies quietly", async () => {
    await resolveAccessRequest(requestId, "denied", "edit", "alice");
    expect(sent.filter((j) => j.body.type === "notify")).toEqual([]);
    expect(await rows(env, "SELECT status FROM access_requests")).toEqual([{ status: "denied" }]);
  });
});

describe("what leaks", () => {
  it("never creates a request notification for someone who can't approve it", async () => {
    for (const userId of ["olive", "ada", "bob"])
      expect(
        await createNotification({
          userId,
          kind: "access_request",
          payload: { message: "salary" },
          pageId: "secret",
          actorId: "kit",
        }),
      ).toBeNull();
    await seedShare(env, "secret", "user", "bob", "view");
    await levelChanged();
    expect(
      await createNotification({
        userId: "bob",
        kind: "access_request",
        payload: {},
        pageId: "secret",
        actorId: "kit",
      }),
    ).toBeNull();
  });

  it("drops the title and note from an approver's inbox once they can't open the page", async () => {
    await seedShare(env, "secret", "user", "bob", "full");
    await requestAccess("secret", "kit", "bonus is 40k");
    await deliver("access_request");
    let [row] = await listNotifications("bob", "ws-default");
    expect(row.page_title).toBe("Alice's salary plan");
    expect(row.access_request).toMatchObject({ status: "pending", message: "bonus is 40k" });

    await env.DB.prepare("DELETE FROM page_shares WHERE subject_id = 'bob'").run();
    await levelChanged();
    [row] = await listNotifications("bob", "ws-default");
    expect(row.page_title).toBeNull();
    expect(row.access_request).toBeUndefined();
    expect(JSON.stringify(row)).not.toContain("40k");
  });

  it("only the newest inbox item for a re-asked request is actionable", async () => {
    await seedShare(env, "secret", "user", "bob", "full");
    const first = await requestAccess("secret", "kit");
    await deliver("access_request");
    const { requestId } = first as { requestId: string };
    await resolveAccessRequest(requestId, "denied", "edit", "bob");
    await new Promise((r) => setTimeout(r, 5));
    await requestAccess("secret", "kit", "please");
    await deliver("access_request");
    const items = (await listNotifications("bob", "ws-default")).filter(
      (n: any) => n.kind === "access_request",
    );
    expect(items).toHaveLength(2);
    const [newer, older] = items as any[];
    expect(newer.access_request).toMatchObject({ id: requestId, status: "pending" });
    expect(older.access_request).toBeUndefined();
  });

  it("stores at most Can edit for a guest shared in full, and lists them as a guest", async () => {
    await setShare("secret", "user", "gus", "full", "alice");
    const [row] = await rows<{ role: string }>(
      env,
      "SELECT role FROM page_shares WHERE page_id = 'secret' AND subject_id = 'gus'",
    );
    expect(row?.role).toBe("edit");
    const { listShares } = await import("@/server/db/queries/shares");
    expect((await listShares("secret")).find((s) => s.subjectId === "gus")?.guest).toBe(true);
  });

  it("keeps an approver who can view but not share from acting on it", async () => {
    await seedShare(env, "secret", "user", "bob", "full");
    await requestAccess("secret", "kit");
    await deliver("access_request");
    await env.DB.prepare("UPDATE page_shares SET role = 'view' WHERE subject_id = 'bob'").run();
    await levelChanged();
    const [row] = await listNotifications("bob", "ws-default");
    expect(row.page_title).toBe("Alice's salary plan");
    expect(row.access_request).toBeUndefined();
  });

  it("tells the no-access screen nothing about the page", async () => {
    const state = await noAccessState({ id: "kit" } as any, "secret");
    expect(state).toEqual({ workspaceId: "ws-default", request: null });
    expect(JSON.stringify(state)).not.toContain("salary");
  });
});

describe("the no-access screen", () => {
  it("only appears for an existing, live page in one of the viewer's workspaces", async () => {
    expect(await noAccessState({ id: "kit" } as any, "missing")).toBeNull();
    await seedWorkspace(env, "ws-b");
    await seedUser(env, "bea", "member", { workspaceId: "ws-b" });
    expect(await noAccessState({ id: "bea" } as any, "secret")).toBeNull();
    expect(
      await noAccessState({ id: "kit", tokenWorkspaceId: "ws-b" } as any, "secret"),
    ).toBeNull();
    expect(await noAccessState({ id: "gus" } as any, "secret")).not.toBeNull();
    await env.DB.prepare("UPDATE pages SET archived = 1 WHERE id = 'secret'").run();
    expect(await noAccessState({ id: "kit" } as any, "secret")).toBeNull();
  });

  it("shows a pending request on a second visit", async () => {
    await requestAccess("secret", "kit");
    expect((await noAccessState({ id: "kit" } as any, "secret"))?.request?.status).toBe("pending");
  });
});

describe("routes", () => {
  it("lets a member ask, and only approvers list and answer", async () => {
    signIn("kit");
    const asked = await call(pageRequests.POST, {
      params: { pageId: "secret" },
      body: { message: "for the audit" },
    });
    expect(asked.status).toBe(200);
    expect(asked.body.status).toBe("pending");
    const id = asked.body.requestId;

    expect((await call(pageRequests.GET, { params: { pageId: "secret" } })).status).toBe(404);
    expect(
      (
        await call(requestRoute.PATCH, {
          method: "PATCH",
          params: { requestId: id },
          body: { status: "granted" },
        })
      ).status,
    ).toBe(404);

    signIn("olive");
    expect((await call(pageRequests.GET, { params: { pageId: "secret" } })).status).toBe(404);

    signIn("alice");
    const listed = await call(pageRequests.GET, { params: { pageId: "secret" } });
    expect(listed.body.requests).toEqual([
      expect.objectContaining({ id, userId: "kit", message: "for the audit", guest: false }),
    ]);
    const answered = await call(requestRoute.PATCH, {
      method: "PATCH",
      params: { requestId: id },
      body: { status: "granted", role: "view" },
    });
    expect(answered.body).toMatchObject({ status: "granted", role: "view" });
  });

  it("refuses a request from someone signed out or outside the workspace", async () => {
    signIn(null);
    expect((await call(pageRequests.POST, { params: { pageId: "secret" }, body: {} })).status).toBe(
      401,
    );
    await seedWorkspace(env, "ws-b");
    await seedUser(env, "bea", "member", { workspaceId: "ws-b" });
    signIn("bea");
    expect((await call(pageRequests.POST, { params: { pageId: "secret" }, body: {} })).status).toBe(
      404,
    );
  });
});

describe("Share on a private page", () => {
  it("knows the page is private and offers no teamspaces", async () => {
    expect(await shareScope("secret-child")).toEqual({ private: true, teamspaceId: null });
    expect(await shareScope("team-page")).toEqual({ private: false, teamspaceId: "ts-open" });
    signIn("alice");
    const res = await call(sharesRoute.GET, { params: { pageId: "secret" } });
    expect(res.body.private).toBe(true);
    expect(res.body.candidates.filter((c: any) => c.kind === "teamspace")).toEqual([]);
  });

  it("offers only the page's own teamspace on a teamspace page", async () => {
    await seedTeamspace(env, "ts-other");
    signIn("olive");
    const res = await call(sharesRoute.GET, { params: { pageId: "team-page" } });
    expect(res.body.private).toBe(false);
    expect(
      res.body.candidates.filter((c: any) => c.kind === "teamspace").map((c: any) => c.id),
    ).toEqual(["ts-open"]);
  });
});

describe("teamspace join requests", () => {
  it("still reach a closed teamspace's owners and list without page actions", async () => {
    await seedTeamspace(env, "ts-closed", { access: "closed", members: { tess: "owner" } });
    signIn("kit");
    expect(
      (await call(joinRoute.POST, { method: "POST", params: { teamspaceId: "ts-closed" } })).body
        .status,
    ).toBe("requested");
    let [row] = await listNotifications("tess", "ws-default");
    expect(row.kind).toBe("access_request");
    expect(row.page_id).toBeNull();
    expect(row.access_request).toBeUndefined();
    expect(JSON.parse(row.payload_json).snippet).toContain("asked to join");
    // The inbox can add them in place, and shows when they're in.
    expect(row.join_request).toEqual({ teamspaceId: "ts-closed", role: "editor", member: false });
    await env.DB.prepare(
      "INSERT INTO teamspace_members (teamspace_id, user_id, role, created_at, updated_at) VALUES ('ts-closed', 'kit', 'editor', '2026', '2026')",
    ).run();
    [row] = await listNotifications("tess", "ws-default");
    expect(row.join_request.member).toBe(true);
  });
});
