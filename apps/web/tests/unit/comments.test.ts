import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedMembership,
  seedPage,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const commentRoute = await import("@app/api/comments/[commentId]/route");
const reactionRoute = await import("@app/api/comments/[commentId]/reactions/route");
const resolveRoute = await import("@app/api/comments/[commentId]/resolve/route");
const pageComments = await import("@app/api/pages/[pageId]/comments/route");
const { listComments } = await import("@/server/db/queries/comments");
const draft = await import("@/ui/comments/draft");

let env: TestEnv;

const text = (value: string) => [{ type: "text", text: value, styles: {} }];
const mention = (id: string, label = id) => ({
  type: "mention",
  props: { kind: "user", id, label },
});

const post = (pageId: string, body: unknown[], extra: Record<string, unknown> = {}) =>
  call(pageComments.POST, { params: { pageId }, body: { body, ...extra } });
const notifications = () =>
  env.jobs.filter((j) => j.body.type === "notify" && j.body.kind === "mention");

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "olivia", "owner");
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "carol");
  await seedUser(env, "viewer");
  await seedUser(env, "gus", "guest");
  await seedTeamspace(env, "ts-open", {
    members: { alice: "owner", bob: "editor", viewer: "viewer" },
  });
  await seedTeamspace(env, "ts-private", { access: "private", members: { alice: "owner" } });
  await seedPage(env, "open-page", { teamspaceId: "ts-open" });
  await seedPage(env, "secret-page", { teamspaceId: "ts-private" });
  signIn("bob");
});

describe("edit and delete", () => {
  it("lets only the author edit and stamps edited_at", async () => {
    const created = await post("open-page", text("first"));
    expect(created.status).toBe(201);
    const id = created.body.comment.id;
    expect(created.body.comment.editedAt).toBeNull();

    signIn("alice");
    const foreign = await call(commentRoute.PATCH, {
      method: "PATCH",
      params: { commentId: id },
      body: { body: text("hijacked") },
    });
    expect(foreign.status).toBe(403);

    signIn("bob");
    const own = await call(commentRoute.PATCH, {
      method: "PATCH",
      params: { commentId: id },
      body: { body: text("changed") },
    });
    expect(own.status).toBe(200);
    const [row] = await rows<{ edited_at: string | null; body_json: string }>(
      env,
      "SELECT edited_at, body_json FROM comments WHERE id = ?",
      [id],
    );
    expect(row?.edited_at).toBeTruthy();
    expect(row?.body_json).toContain("changed");
  });

  it("lets the author or full access delete, and nobody else", async () => {
    const id = (await post("open-page", text("mine"))).body.comment.id;
    signIn("carol");
    expect(
      (await call(commentRoute.DELETE, { method: "DELETE", params: { commentId: id } })).status,
    ).toBe(403);
    signIn("bob");
    expect(
      (await call(commentRoute.DELETE, { method: "DELETE", params: { commentId: id } })).status,
    ).toBe(200);

    signIn("bob");
    const second = (await post("open-page", text("again"))).body.comment.id;
    signIn("viewer");
    expect(
      (await call(commentRoute.DELETE, { method: "DELETE", params: { commentId: second } })).status,
    ).toBe(403);
    signIn("alice");
    expect(
      (await call(commentRoute.DELETE, { method: "DELETE", params: { commentId: second } })).status,
    ).toBe(200);
  });

  it("deletes the whole thread when its first comment is deleted", async () => {
    const root = (await post("open-page", text("root"))).body.comment;
    signIn("alice");
    const reply = (await post("open-page", text("reply"), { threadId: root.threadId })).body
      .comment;
    signIn("bob");
    const res = await call(commentRoute.DELETE, {
      method: "DELETE",
      params: { commentId: root.id },
    });
    expect(res.body.threadDeleted).toBe(true);
    expect(await listComments("open-page")).toEqual([]);
    expect(reply.threadId).toBe(root.id);
  });

  it("deletes only the reply when a reply is deleted", async () => {
    const root = (await post("open-page", text("root"))).body.comment;
    const reply = (await post("open-page", text("reply"), { threadId: root.threadId })).body
      .comment;
    const res = await call(commentRoute.DELETE, {
      method: "DELETE",
      params: { commentId: reply.id },
    });
    expect(res.body.threadDeleted).toBe(false);
    expect((await listComments("open-page")).map((c) => c.id)).toEqual([root.id]);
  });
});

describe("reactions", () => {
  it("toggles a reaction and aggregates every reaction for a page in one listing", async () => {
    const a = (await post("open-page", text("a"))).body.comment.id;
    const b = (await post("open-page", text("b"))).body.comment.id;
    const react = (commentId: string, emoji: string) =>
      call(reactionRoute.POST, { params: { commentId }, body: { emoji } });

    expect((await react(a, "👍")).body.added).toBe(true);
    signIn("alice");
    expect((await react(a, "👍")).body.added).toBe(true);
    expect((await react(a, "🎉")).body.added).toBe(true);
    expect((await react(b, "👍")).body.added).toBe(true);
    // Long sequences (skin tones, ZWJ families, kissing couples) are still one emoji.
    expect((await react(b, "👩🏽‍❤️‍💋‍👨🏿")).body.added).toBe(true);

    const listed = await listComments("open-page");

    const first = listed.find((c) => c.id === a)!;
    const thumbs = first.reactions.find((r) => r.emoji === "👍")!;
    expect(thumbs.users.sort()).toEqual(["alice", "bob"]);
    expect(thumbs.names.sort()).toEqual(["alice", "bob"]);
    expect(first.reactions.find((r) => r.emoji === "🎉")!.users).toEqual(["alice"]);
    expect(listed.find((c) => c.id === b)!.reactions).toHaveLength(2);

    expect((await react(a, "👍")).body.added).toBe(false);
    const again = (await listComments("open-page")).find((c) => c.id === a)!;
    expect(again.reactions.find((r) => r.emoji === "👍")!.users).toEqual(["bob"]);
  });

  it("rejects oversized emoji and reactions from people who cannot comment", async () => {
    const id = (await post("open-page", text("a"))).body.comment.id;
    expect(
      (
        await call(reactionRoute.POST, {
          params: { commentId: id },
          body: { emoji: "x".repeat(80) },
        })
      ).status,
    ).toBe(400);
    signIn("viewer");
    expect(
      (await call(reactionRoute.POST, { params: { commentId: id }, body: { emoji: "👍" } })).status,
    ).toBe(403);
    expect(await rows(env, "SELECT * FROM comment_reactions")).toEqual([]);
  });
});

describe("resolve", () => {
  it("resolves and reopens a whole thread", async () => {
    const root = (await post("open-page", text("root"))).body.comment;
    const reply = (await post("open-page", text("reply"), { threadId: root.threadId })).body
      .comment;
    const set = (resolved: boolean) =>
      call(resolveRoute.POST, { params: { commentId: reply.id }, body: { resolved } });
    expect((await set(true)).status).toBe(200);
    expect((await listComments("open-page")).every((c) => c.resolved)).toBe(true);
    expect((await set(false)).status).toBe(200);
    expect((await listComments("open-page")).some((c) => c.resolved)).toBe(false);
  });
});

describe("mentions", () => {
  it("notifies mentioned members who can view the page", async () => {
    const res = await post("open-page", [
      ...text("hey "),
      mention("alice"),
      ...text(" and "),
      mention("carol"),
      ...text(" and myself "),
      mention("bob"),
    ]);
    expect(res.status).toBe(201);
    expect(
      notifications()
        .map((j) => j.body.userId)
        .sort(),
    ).toEqual(["alice", "carol"]);
    expect(notifications()[0]!.body.pageId).toBe("open-page");
  });

  it("does not notify members who cannot view the page", async () => {
    signIn("alice");
    const res = await post("secret-page", [mention("bob"), mention("olivia")]);
    expect(res.status).toBe(201);
    expect(notifications().map((j) => j.body.userId)).toEqual(["olivia"]);
  });

  it("refuses mentions of people outside the workspace or no longer active", async () => {
    await seedWorkspace(env, "ws-other", { slug: "other" });
    await seedUser(env, "zed", "member", { workspaceId: "ws-other" });
    await seedMembership(env, "ws-default", "carol", "member", "suspended");
    expect((await post("open-page", [mention("zed")])).status).toBe(400);
    expect((await post("open-page", [mention("carol")])).status).toBe(400);
    expect(notifications()).toEqual([]);
    expect(await rows(env, "SELECT * FROM comments")).toEqual([]);
  });

  it("notifies only newly added mentions when editing", async () => {
    const id = (await post("open-page", [mention("alice")])).body.comment.id;
    env.jobs.length = 0;
    const res = await call(commentRoute.PATCH, {
      method: "PATCH",
      params: { commentId: id },
      body: { body: [mention("alice"), mention("carol")] },
    });
    expect(res.status).toBe(200);
    expect(notifications().map((j) => j.body.userId)).toEqual(["carol"]);
  });
});

describe("workspace isolation", () => {
  it("hides a workspace's comments from members of another workspace", async () => {
    const id = (await post("open-page", text("internal"))).body.comment.id;
    await seedWorkspace(env, "ws-other", { slug: "other" });
    await seedUser(env, "zed", "owner", { workspaceId: "ws-other" });
    signIn("zed");
    expect((await call(pageComments.GET, { params: { pageId: "open-page" } })).status).toBe(404);
    expect((await post("open-page", text("intrusion"))).status).toBe(404);
    expect(
      (
        await call(commentRoute.PATCH, {
          method: "PATCH",
          params: { commentId: id },
          body: { body: [] },
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(commentRoute.DELETE, { method: "DELETE", params: { commentId: id } })).status,
    ).toBe(404);
    expect(
      (await call(reactionRoute.POST, { params: { commentId: id }, body: { emoji: "👍" } })).status,
    ).toBe(404);
    expect(await rows(env, "SELECT * FROM comment_reactions")).toEqual([]);
  });
});

describe("composer drafts", () => {
  it("round-trips mention tokens through a body", () => {
    const body = draft.draftToBody({
      text: "hi @Ann Lee, and @Ann",
      mentions: [
        { id: "u1", label: "Ann Lee" },
        { id: "u2", label: "Ann" },
      ],
    });
    expect(body).toEqual([
      { type: "text", text: "hi ", styles: {} },
      { type: "mention", props: { kind: "user", id: "u1", label: "Ann Lee" } },
      { type: "text", text: ", and ", styles: {} },
      { type: "mention", props: { kind: "user", id: "u2", label: "Ann" } },
    ]);
    expect(draft.bodyToDraft(body).text).toBe("hi @Ann Lee, and @Ann");
  });

  it("drops a mention token once its text is edited", () => {
    expect(draft.draftToBody({ text: "@An", mentions: [{ id: "u1", label: "Ann" }] })).toEqual([
      { type: "text", text: "@An", styles: {} },
    ]);
  });

  it("finds the active mention query at the caret", () => {
    expect(draft.activeMentionQuery("hello @al", 9)).toEqual({ start: 6, query: "al" });
    expect(draft.activeMentionQuery("mail@al", 7)).toBeNull();
    expect(draft.activeMentionQuery("@a b", 4)).toBeNull();
  });

  it("filters threads by state", () => {
    const threads = [[{ resolved: false }], [{ resolved: true }]];
    expect(draft.filterThreads(threads, "open")).toHaveLength(1);
    expect(draft.filterThreads(threads, "resolved")).toHaveLength(1);
    expect(draft.filterThreads(threads, "all")).toHaveLength(2);
  });
});
