import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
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

const policyRoute = await import("@app/api/workspace/policy/route");
const publishRoute = await import("@app/api/pages/[pageId]/publish/route");
const sharesRoute = await import("@app/api/pages/[pageId]/shares/route");
const exportRoute = await import("@app/api/pages/[pageId]/export/route");
const teamspacesRoute = await import("@app/api/teamspaces/route");
const adminTeamspaces = await import("@app/api/workspace/teamspaces/route");
const publicPages = await import("@app/api/workspace/public-pages/route");
const webhooksRoute = await import("@app/api/workspace/webhooks/route");
const webhookRoute = await import("@app/api/workspace/webhooks/[webhookId]/route");
const webhookTest = await import("@app/api/workspace/webhooks/[webhookId]/test/route");
const emojiRoute = await import("@app/api/workspace/emoji/route");
const emojiItem = await import("@app/api/workspace/emoji/[emojiId]/route");
const stickerRoute = await import("@app/api/workspace/stickers/route");
const stickerItem = await import("@app/api/workspace/stickers/[stickerId]/route");
const linksRoute = await import("@app/api/workspace/join-links/route");
const { pageByWorkspaceSlug, publishPage } = await import("@/server/db/queries/shares");
const { resolvePagePermission } = await import("@/server/permissions");
const { recordActivity } = await import("@/server/db/queries/activity");
const { createInvite } = await import("@/server/tenancy/invites");
const { requireWorkspaceContext } = await import("@/server/tenancy/context");
const { joinDefaultTeamspaces } = await import("@/server/tenancy/default-teamspaces");
const { getWorkspaceById } = await import("@/server/tenancy/workspaces");
const { localClear } = await import("@/server/cache/local");
const webhooks = await import("@/server/integrations/webhooks");
const policy = await import("@/server/workspace-policy");

let env: TestEnv;

const setPolicy = async (body: Record<string, unknown>) => {
  signIn("olivia");
  const res = await call(policyRoute.PATCH, { method: "PATCH", body });
  expect(res.status).toBe(200);
  localClear();
  return res.body.policy;
};

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "olivia", "owner");
  await seedUser(env, "adam", "admin");
  await seedUser(env, "alice");
  await seedUser(env, "gus", "guest");
  await seedTeamspace(env, "ts-open", { members: { alice: "owner", adam: "editor" } });
  await seedTeamspace(env, "ts-private", { access: "private", members: { alice: "owner" } });
  await seedPage(env, "team-page", { teamspaceId: "ts-open", title: "Roadmap" });
  await seedPage(env, "alice-private", { createdBy: "alice", title: "Diary" });
});

describe("policy helpers", () => {
  it("defaults to the permissive behaviour Easel always had", () => {
    expect(policy.policyOf({})).toEqual(policy.DEFAULT_POLICY);
    expect(policy.canPublish({}, "member")).toBe(true);
    expect(policy.canExport({}, "guest")).toBe(true);
  });

  it("narrows by role", () => {
    expect(policy.canPublish({ publishing: "admins" }, "member")).toBe(false);
    expect(policy.canPublish({ publishing: "admins" }, "admin")).toBe(true);
    expect(policy.canPublish({ publishing: "off" }, "owner")).toBe(false);
    expect(policy.canExport({ exports: "admins" }, "member")).toBe(false);
    expect(policy.canExport({ exports: "admins" }, "owner")).toBe(true);
    expect(() => policy.requireCanInviteGuests({ guestInvites: "off" }, "owner")).toThrow();
    expect(() => policy.requireCanInviteGuests({ guestInvites: "admins" }, "member")).toThrow();
    expect(() =>
      policy.requireCanCreateTeamspace({ teamspaceCreation: "admins" }, "admin"),
    ).not.toThrow();
    expect(policy.searchIndexingAllowed({ allowSearchIndexing: false }, true)).toBe(false);
    expect(policy.searchIndexingAllowed({}, true)).toBe(true);
  });
});

describe("policy route", () => {
  it("is admin-only to change and validates default teamspaces", async () => {
    signIn("alice");
    expect((await call(policyRoute.GET)).status).toBe(200);
    expect(
      (await call(policyRoute.PATCH, { method: "PATCH", body: { publishing: "off" } })).status,
    ).toBe(403);
    signIn("olivia");
    const bad = await call(policyRoute.PATCH, {
      method: "PATCH",
      body: { defaultTeamspaceIds: ["ts-private"] },
    });
    expect(bad.status).toBe(400);
    const unknown = await call(policyRoute.PATCH, {
      method: "PATCH",
      body: { somethingElse: true },
    });
    expect(unknown.status).toBe(400);
    expect((await setPolicy({ defaultTeamspaceIds: ["ts-open"] })).defaultTeamspaceIds).toEqual([
      "ts-open",
    ]);
  });
});

describe("publishing policy", () => {
  const publish = () =>
    call(publishRoute.POST, { method: "POST", params: { pageId: "team-page" }, body: {} });

  it("lets only admins publish when restricted", async () => {
    await setPolicy({ publishing: "admins" });
    signIn("alice");
    expect((await publish()).status).toBe(403);
    signIn("adam");
    expect((await publish()).status).toBe(200);
  });

  it("turning publishing off blocks new links and hides existing ones", async () => {
    await publishPage("team-page", "alice", { slug: "roadmap" });
    localClear();
    expect(await pageByWorkspaceSlug("easel", "roadmap")).not.toBeNull();
    expect(await resolvePagePermission(null, "team-page")).toBe("view");

    await setPolicy({ publishing: "off" });
    expect(await pageByWorkspaceSlug("easel", "roadmap")).toBeNull();
    expect(await resolvePagePermission(null, "team-page")).toBe("none");
    signIn("olivia");
    expect((await publish()).status).toBe(403);
    const share = await call(sharesRoute.PUT, {
      method: "PUT",
      params: { pageId: "team-page" },
      body: { subjectType: "public", role: "view" },
    });
    expect(share.status).toBe(403);
  });
});

describe("export policy", () => {
  it("stops members exporting when admins-only", async () => {
    await setPolicy({ exports: "admins" });
    signIn("alice");
    const res = await call(exportRoute.GET, { params: { pageId: "team-page" } });
    expect(res.status).toBe(403);
    signIn("olivia");
    const ok = await call(exportRoute.GET, { params: { pageId: "team-page" } });
    expect(ok.status).toBe(200);
  });
});

describe("teamspace policy", () => {
  it("limits teamspace creation to admins", async () => {
    await setPolicy({ teamspaceCreation: "admins" });
    signIn("alice");
    expect((await call(teamspacesRoute.POST, { body: { name: "Mine" } })).status).toBe(403);
    signIn("adam");
    expect((await call(teamspacesRoute.POST, { body: { name: "Admins" } })).status).toBe(201);
  });

  it("lists every teamspace for admins only", async () => {
    signIn("alice");
    expect((await call(adminTeamspaces.GET)).status).toBe(403);
    signIn("olivia");
    const res = await call(adminTeamspaces.GET);
    expect(res.status).toBe(200);
    const priv = res.body.teamspaces.find((t: any) => t.id === "ts-private");
    expect(priv.access).toBe("private");
    expect(priv.owners.map((o: any) => o.id)).toEqual(["alice"]);
    expect(res.body.teamspaces.find((t: any) => t.id === "ts-open").memberCount).toBe(2);
  });

  it("adds new members to default teamspaces", async () => {
    await seedTeamspace(env, "ts-all", { defaultRole: "commenter" });
    await setPolicy({ defaultTeamspaceIds: ["ts-all"] });
    await seedUser(env, "newbie");
    const ws = await getWorkspaceById(DEFAULT_WORKSPACE);
    await joinDefaultTeamspaces(ws!, ["newbie"]);
    expect(
      await rows(env, "SELECT teamspace_id, role FROM teamspace_members WHERE user_id = 'newbie'"),
    ).toEqual([{ teamspace_id: "ts-all", role: "commenter" }]);
  });
});

describe("guest and invite link policy", () => {
  it("blocks guest invites when turned off", async () => {
    await setPolicy({ guestInvites: "off" });
    signIn("olivia");
    const ctx = await requireWorkspaceContext();
    await expect(
      createInvite(ctx, "team-page", { role: "view", maxUses: 1, expiresInDays: 7 }),
    ).rejects.toThrow(/turned off/);
  });

  it("blocks invite links when turned off", async () => {
    await setPolicy({ allowJoinLinks: false });
    signIn("olivia");
    const res = await call(linksRoute.POST, { method: "POST", body: {} });
    expect(res.status).toBe(403);
  });
});

describe("public pages admin", () => {
  it("lists and unpublishes published pages", async () => {
    await publishPage("team-page", "alice", { slug: "roadmap" });
    signIn("alice");
    expect((await call(publicPages.GET)).status).toBe(403);
    signIn("adam");
    const res = await call(publicPages.GET);
    expect(res.body.pages).toMatchObject([
      { pageId: "team-page", title: "Roadmap", path: "/p/easel/roadmap" },
    ]);
    const del = await call(publicPages.DELETE, {
      method: "DELETE",
      path: "/?pageId=team-page",
    });
    expect(del.status).toBe(200);
    expect(await rows(env, "SELECT page_id FROM published_pages")).toEqual([]);
  });
});

describe("webhooks", () => {
  it("signs payloads in a verifiable way", async () => {
    const sig = await webhooks.signWebhook("whsec_test", 1700000000, '{"a":1}');
    expect(sig).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(await webhooks.verifyWebhookSignature("whsec_test", sig, '{"a":1}', 1700000100)).toBe(
      true,
    );
    expect(await webhooks.verifyWebhookSignature("whsec_test", sig, '{"a":2}', 1700000100)).toBe(
      false,
    );
    expect(await webhooks.verifyWebhookSignature("whsec_other", sig, '{"a":1}', 1700000100)).toBe(
      false,
    );
    expect(await webhooks.verifyWebhookSignature("whsec_test", sig, '{"a":1}', 1700009999)).toBe(
      false,
    );
  });

  it("maps activity to events and ignores rows", () => {
    expect(webhooks.webhookEventForActivity("page.renamed", { isRow: false })).toBe("page.updated");
    expect(webhooks.webhookEventForActivity("page.created", { isRow: true })).toBeNull();
    expect(webhooks.webhookEventForActivity("page.archived", { isRow: false })).toBe(
      "page.deleted",
    );
    expect(webhooks.webhookEventForActivity("comment.created", null)).toBe("comment.created");
    expect(webhooks.webhookEventForActivity("view.created", { isRow: false })).toBeNull();
  });

  it("is admin-only, rejects private addresses, and hides the secret after creation", async () => {
    signIn("alice");
    expect((await call(webhooksRoute.GET)).status).toBe(403);
    signIn("olivia");
    const local = await call(webhooksRoute.POST, {
      body: { url: "http://127.0.0.1/hook", events: ["page.created"] },
    });
    expect(local.status).toBe(400);
    const created = await call(webhooksRoute.POST, {
      body: { name: "Sync", url: "https://hooks.example.com/easel", events: ["page.updated"] },
    });
    expect(created.status).toBe(201);
    expect(created.body.secret).toMatch(/^whsec_/);
    const list = await call(webhooksRoute.GET);
    expect(JSON.stringify(list.body)).not.toContain(created.body.secret);
    signIn("adam");
    const id = created.body.webhook.id;
    const rolled = await call(webhookRoute.PATCH, {
      method: "PATCH",
      params: { webhookId: id },
      body: { rollSecret: true },
    });
    expect(rolled.body.secret).not.toBe(created.body.secret);
    expect(
      (await call(webhookRoute.DELETE, { method: "DELETE", params: { webhookId: id } })).status,
    ).toBe(200);
  });

  it("queues deliveries for teamspace pages but never private ones", async () => {
    signIn("olivia");
    const created = await call(webhooksRoute.POST, {
      body: { url: "https://hooks.example.com/easel", events: ["page.updated"] },
    });
    env.jobs.length = 0;
    await recordActivity({ actorId: "alice", pageId: "team-page", kind: "page.renamed" });
    await recordActivity({ actorId: "alice", pageId: "alice-private", kind: "page.renamed" });
    await recordActivity({ actorId: "alice", pageId: "team-page", kind: "comment.created" });
    const sent = env.jobs.map((j) => j.body).filter((j) => j.type === "webhook_deliver");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      webhookId: created.body.webhook.id,
      event: "page.updated",
      data: { page: { id: "team-page", title: "Roadmap" } },
    });
  });

  it("sends a signed test delivery and records the result", async () => {
    signIn("olivia");
    const created = await call(webhooksRoute.POST, {
      body: { url: "https://hooks.example.com/easel", events: ["page.created"] },
    });
    const seen: { headers: Headers; body: string }[] = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      seen.push({ headers: new Headers(init?.headers), body: String(init?.body) });
      return new Response("ok", { status: 200 });
    });
    try {
      const res = await call(webhookTest.POST, {
        method: "POST",
        params: { webhookId: created.body.webhook.id },
      });
      expect(res.body.result).toEqual({ ok: true, status: 200, error: null });
      expect(res.body.webhook.lastStatus).toBe(200);
      const header = seen[0]!.headers.get("x-easel-signature")!;
      expect(
        await webhooks.verifyWebhookSignature(created.body.secret, header, seen[0]!.body),
      ).toBe(true);
      expect(JSON.parse(seen[0]!.body).type).toBe("ping");
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe("custom emoji", () => {
  async function seedImage(id: string, uploadedBy: string, mime = "image/png") {
    await env.DB.prepare(
      "INSERT INTO files (id, r2_key, name, mime, size, sha256, uploaded_by, status, kind, workspace_id, created_at, updated_at) VALUES (?, ?, ?, ?, 10, ?, ?, 'ready', 'upload', ?, '2026', '2026')",
    )
      .bind(
        id,
        `ws/${DEFAULT_WORKSPACE}/${id}`,
        `${id}.png`,
        mime,
        id,
        uploadedBy,
        DEFAULT_WORKSPACE,
      )
      .run();
  }

  it("lets members add emoji from their own uploads and only admins remove others'", async () => {
    await seedImage("f-party", "alice");
    await seedImage("f-pdf", "alice", "application/pdf");
    signIn("gus");
    expect((await call(emojiRoute.POST, { body: { name: "x", fileId: "f-party" } })).status).toBe(
      403,
    );
    signIn("adam");
    expect(
      (await call(emojiRoute.POST, { body: { name: "party", fileId: "f-party" } })).status,
    ).toBe(404);
    signIn("alice");
    expect((await call(emojiRoute.POST, { body: { name: "doc", fileId: "f-pdf" } })).status).toBe(
      400,
    );
    const made = await call(emojiRoute.POST, {
      body: { name: ":Party Parrot:", fileId: "f-party" },
    });
    expect(made.status).toBe(201);
    expect(made.body.emoji.name).toBe("party_parrot");
    expect(
      (await call(emojiRoute.POST, { body: { name: "party_parrot", fileId: "f-party" } })).status,
    ).toBe(409);
    signIn("gus");
    expect((await call(emojiRoute.GET)).body.emoji.map((e: any) => e.name)).toEqual([
      "party_parrot",
    ]);
    signIn("adam");
    const del = await call(emojiItem.DELETE, {
      method: "DELETE",
      params: { emojiId: made.body.emoji.id },
    });
    expect(del.status).toBe(200);
    expect(await rows(env, "SELECT * FROM workspace_emoji")).toEqual([]);
  });

  it("lets members add stickers, keeps names and pictures unique, and clears them on delete", async () => {
    await seedImage("f-wave", "alice");
    await seedImage("f-pdf2", "alice", "application/pdf");
    signIn("gus");
    expect(
      (await call(stickerRoute.POST, { body: { name: "Wave", fileId: "f-wave" } })).status,
    ).toBe(403);
    signIn("alice");
    expect(
      (await call(stickerRoute.POST, { body: { name: "Doc", fileId: "f-pdf2" } })).status,
    ).toBe(400);
    expect((await call(stickerRoute.POST, { body: { name: "?", fileId: "f-wave" } })).status).toBe(
      400,
    );
    const made = await call(stickerRoute.POST, {
      body: { name: "  Big  Wave ", fileId: "f-wave" },
    });
    expect(made.status).toBe(201);
    expect(made.body.sticker.name).toBe("Big Wave");
    expect(
      (await call(stickerRoute.POST, { body: { name: "big wave", fileId: "f-wave" } })).status,
    ).toBe(409);
    signIn("gus");
    expect((await call(stickerRoute.GET)).body.stickers.map((x: any) => x.name)).toEqual([
      "Big Wave",
    ]);
    signIn("adam");
    const del = await call(stickerItem.DELETE, {
      method: "DELETE",
      params: { stickerId: made.body.sticker.id },
    });
    expect(del.status).toBe(200);
    expect(await rows(env, "SELECT * FROM workspace_stickers")).toEqual([]);
  });
});
