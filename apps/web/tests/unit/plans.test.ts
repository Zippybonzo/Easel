import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { localClear } = await import("@/server/cache/local");
const { getQuotas } = await import("@/server/tenancy/workspaces");
const plans = await import("@/server/plans");
const planRoute = await import("@app/api/workspace/plan/route");
const tokensRoute = await import("@app/api/tokens/route");
const auditRoute = await import("@app/api/workspace/audit/route");
const adminPlan = await import("@app/api/admin/workspaces/[id]/plan/route");
const adminPlanEdit = await import("@app/api/admin/plans/[id]/route");
const adminRequest = await import("@app/api/admin/upgrade-requests/[id]/route");

let env: TestEnv;

beforeEach(async () => {
  env = installTestEnv();
  (env as any).MULTI_TENANCY = "on";
  (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
  await seedUser(env, "root", "member");
  await seedUser(env, "owner", "owner");
  await seedWorkspace(env, "ws-b");
  await seedUser(env, "boss", "owner", { workspaceId: "ws-b" });
  localClear();
  signIn("owner");
});

const setPlan = async (id: string, planId: string, custom = 0) => {
  await env.DB.prepare("UPDATE workspace SET plan_id = ? WHERE id = ?").bind(planId, id).run();
  await env.DB.prepare("UPDATE workspace_quotas SET custom = ? WHERE workspace_id = ?")
    .bind(custom, id)
    .run();
  localClear();
};

describe("catalog", () => {
  it("seeds four plans, smallest first, free with no features", async () => {
    const list = await plans.listPlans();
    expect(list.map((p) => p.id)).toEqual(["free", "pro", "business", "enterprise"]);
    expect(list[0]!.features).toEqual([]);
    expect(list[1]!.features).toContain("automations");
  });

  it("formats prices and limits", () => {
    expect(plans.formatPrice(0)).toBe("Free");
    expect(plans.formatPrice(800)).toBe("$8");
    expect(plans.formatPrice(null)).toBe("Custom");
    expect(plans.formatQuota("storageBytes", 2 * 1024 ** 3)).toBe("2 GB");
    expect(plans.formatQuota("maxPages", 50_000)).toBe("50,000");
  });
});

describe("limits", () => {
  it("follow the plan unless an operator set them by hand", async () => {
    await setPlan(DEFAULT_WORKSPACE, "free");
    expect((await getQuotas(DEFAULT_WORKSPACE)).maxMembers).toBe(10);
    await setPlan(DEFAULT_WORKSPACE, "pro");
    expect((await getQuotas(DEFAULT_WORKSPACE)).maxMembers).toBe(100);
    await setPlan(DEFAULT_WORKSPACE, "pro", 1);
    expect((await getQuotas(DEFAULT_WORKSPACE)).maxMembers).toBe(1000);
  });

  it("ignore plans when multi-tenancy is off", async () => {
    (env as any).MULTI_TENANCY = "off";
    await setPlan(DEFAULT_WORKSPACE, "free");
    expect((await getQuotas(DEFAULT_WORKSPACE)).maxMembers).toBe(250);
    await expect(plans.requireFeature(DEFAULT_WORKSPACE, "automations")).resolves.toBeUndefined();
  });
});

describe("paywall", () => {
  it("refuses a feature the plan lacks with a 402 that names the plan to upgrade to", async () => {
    await setPlan(DEFAULT_WORKSPACE, "free");
    const error = await plans.requireFeature(DEFAULT_WORKSPACE, "automations").catch((e) => e);
    expect(error.code).toBe("plan_required");
    expect(error.status).toBe(402);
    expect(error.details).toMatchObject({ feature: "automations", requiredPlan: "pro" });
    await setPlan(DEFAULT_WORKSPACE, "pro");
    await expect(plans.requireFeature(DEFAULT_WORKSPACE, "automations")).resolves.toBeUndefined();
    await expect(plans.requireFeature(DEFAULT_WORKSPACE, "audit_log")).rejects.toMatchObject({
      details: { requiredPlan: "business" },
    });
  });

  it("gates API tokens and the audit log routes", async () => {
    await setPlan(DEFAULT_WORKSPACE, "free");
    const token = await call(tokensRoute.POST, { body: { name: "ci" } });
    expect(token.status).toBe(402);
    expect(token.body.error.code).toBe("plan_required");
    expect((await call(auditRoute.GET)).status).toBe(402);
    await setPlan(DEFAULT_WORKSPACE, "business");
    expect((await call(tokensRoute.POST, { body: { name: "ci" } })).status).toBe(201);
    expect((await call(auditRoute.GET)).status).toBe(200);
  });
});

describe("upgrade requests", () => {
  it("are asked for by an admin, one at a time, and settled by a platform admin", async () => {
    await setPlan(DEFAULT_WORKSPACE, "free");
    const overview = await call(planRoute.GET);
    expect(overview.status).toBe(200);
    expect(overview.body.plan.id).toBe("free");
    expect(overview.body.limits.maxMembers).toBe(10);

    expect((await call(planRoute.POST, { body: { toPlanId: "nope" } })).status).toBe(404);
    expect((await call(planRoute.POST, { body: { toPlanId: "free" } })).status).toBe(400);
    const made = await call(planRoute.POST, {
      body: { toPlanId: "pro", message: "We need automations", trigger: "feature:automations" },
    });
    expect(made.status).toBe(201);
    expect((await call(planRoute.POST, { body: { toPlanId: "business" } })).status).toBe(409);
    expect((await call(planRoute.GET)).body.pending.toPlanId).toBe("pro");

    // A platform admin settles it.
    signIn("root");
    const id = made.body.id as string;
    expect(
      (await call(adminRequest.POST, { params: { id }, body: { decision: "decline" } })).status,
    ).toBe(400);
    const approved = await call(adminRequest.POST, {
      params: { id },
      body: { decision: "approve", note: "Welcome aboard" },
    });
    expect(approved.status).toBe(200);
    expect(
      (await rows<any>(env, "SELECT plan_id FROM workspace WHERE id = ?", [DEFAULT_WORKSPACE]))[0]
        .plan_id,
    ).toBe("pro");
    expect((await getQuotas(DEFAULT_WORKSPACE)).maxMembers).toBe(100);
    expect(
      (await rows<any>(env, "SELECT action FROM admin_audit_log WHERE action = 'workspace.plan'"))
        .length,
    ).toBe(1);
    expect(
      (await call(adminRequest.POST, { params: { id }, body: { decision: "approve" } })).status,
    ).toBe(409);
  });

  it("can be withdrawn", async () => {
    await call(planRoute.POST, { body: { toPlanId: "pro" } });
    expect((await call(planRoute.DELETE, { method: "DELETE" })).status).toBe(200);
    expect((await call(planRoute.GET)).body.pending).toBeNull();
    expect((await call(planRoute.POST, { body: { toPlanId: "pro" } })).status).toBe(201);
  });
});

describe("admin", () => {
  it("assigns a plan and applies its limits, or keeps custom ones", async () => {
    signIn("root");
    await setPlan("ws-b", "free", 1);
    const put = (body: Record<string, unknown>) =>
      call(adminPlan.PUT, { params: { id: "ws-b" }, body });
    expect((await put({ planId: "missing" })).status).toBe(400);
    expect((await put({ planId: "pro", keepCustomLimits: true })).status).toBe(200);
    expect((await getQuotas("ws-b")).maxMembers).toBe(1000);
    expect((await put({ planId: "pro" })).status).toBe(200);
    expect((await getQuotas("ws-b")).maxMembers).toBe(100);
  });

  it("edits a plan, and a workspace on it sees the change", async () => {
    signIn("root");
    await setPlan("ws-b", "pro");
    const current = (await plans.getPlan("pro"))!;
    const res = await call(adminPlanEdit.PUT, {
      params: { id: "pro" },
      body: {
        name: "Pro",
        tagline: current.tagline,
        priceCents: 900,
        isPublic: true,
        quotas: { ...current.quotas, maxMembers: 150 },
        features: ["automations"],
      },
    });
    expect(res.status).toBe(200);
    expect((await getQuotas("ws-b")).maxMembers).toBe(150);
    await expect(plans.requireFeature("ws-b", "api_access")).rejects.toMatchObject({
      code: "plan_required",
    });
  });

  it("is closed to people who aren't platform admins", async () => {
    signIn("owner");
    expect(
      (await call(adminPlan.PUT, { params: { id: "ws-b" }, body: { planId: "pro" } })).status,
    ).toBe(404);
  });
});

describe("moving existing workspaces to Business", () => {
  it("moves free workspaces, keeps the default on enterprise, and spares oversized custom limits", async () => {
    await setPlan(DEFAULT_WORKSPACE, "enterprise", 1);
    await seedWorkspace(env, "ws-small");
    await seedWorkspace(env, "ws-big");
    await setPlan("ws-small", "free", 1);
    await setPlan("ws-big", "free", 1);
    await env.DB.prepare(
      "UPDATE workspace_quotas SET max_members = 5000 WHERE workspace_id = 'ws-big'",
    ).run();
    const sql = readFileSync(
      resolve(__dirname, "../../drizzle/0044_existing_workspaces_business.sql"),
      "utf8",
    );
    for (const stmt of sql.split("--> statement-breakpoint")) await env.DB.prepare(stmt).run();
    localClear();
    const plan = async (id: string) =>
      (await rows<any>(env, "SELECT plan_id FROM workspace WHERE id = ?", [id]))[0].plan_id;
    expect(await plan("ws-small")).toBe("business");
    expect(await plan("ws-big")).toBe("business");
    expect(await plan(DEFAULT_WORKSPACE)).toBe("enterprise");
    expect((await getQuotas("ws-small")).maxMembers).toBe(1000);
    expect((await getQuotas("ws-big")).maxMembers).toBe(5000);
  });
});
