import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, call, installTestEnv, rows, seedUser, signIn } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { ADMIN_ROLES, roleCan, roleScopes, ADMIN_SCOPES } = await import("@/lib/admin-rbac");
const { evaluateFlag } = await import("@/lib/flags");
const { assignVariant, compareToControl, summariseResults } = await import("@/lib/experiment");
const { localClear } = await import("@/server/cache/local");
const { flagContext, flagEnabled, enabledFlags, experimentVariant, trackExperimentEvent } =
  await import("@/server/flags");

const adminsRoute = await import("@app/api/admin/admins/route");
const adminRoute = await import("@app/api/admin/admins/[userId]/route");
const flagsRoute = await import("@app/api/admin/flags/route");
const flagRoute = await import("@app/api/admin/flags/[key]/route");
const experimentsRoute = await import("@app/api/admin/experiments/route");
const experimentRoute = await import("@app/api/admin/experiments/[id]/route");
const requestsRoute = await import("@app/api/admin/requests/route");
const auditRoute = await import("@app/api/admin/audit/route");

let env: TestEnv;
beforeEach(async () => {
  env = installTestEnv();
  (env as any).PLATFORM_ADMIN_DISCORD_IDS = "d-root";
  localClear();
  await seedUser(env, "root", "member", { workspaceId: null });
  await seedUser(env, "ann", "member", { workspaceId: null });
  await seedUser(env, "bob", "member", { workspaceId: null });
  signIn("root");
});

const grant = (userId: string, role: string) => call(adminsRoute.POST, { body: { userId, role } });

describe("roles and scopes", () => {
  it("lets write imply read, and only owners manage admins", () => {
    expect(roleCan("billing", "plans.read")).toBe(true);
    expect(roleCan("developer", "flags.read")).toBe(true);
    expect(roleCan("viewer", "flags.write")).toBe(false);
    expect(roleCan("admin", "admins.write")).toBe(false);
    expect(roleCan("owner", "admins.write")).toBe(true);
    for (const s of ADMIN_SCOPES) expect(roleCan("owner", s)).toBe(true);
    expect(ADMIN_ROLES.every((r) => roleScopes(r).length > 0)).toBe(true);
  });

  it("never lets a read-only role write anything", () => {
    for (const s of roleScopes("viewer")) expect(s.endsWith(".read")).toBe(true);
  });
});

describe("RBAC on the admin API", () => {
  it("defaults a granted admin to the admin role and records roles in the audit log", async () => {
    expect((await grant("ann", "admin")).status).toBe(200);
    const list = await call(adminsRoute.GET);
    expect(list.body.tableAdmins[0].role).toBe("admin");
    const audit = await rows<{ metadata_json: string }>(
      env,
      "SELECT metadata_json FROM admin_audit_log WHERE action = 'admin.grant'",
    );
    expect(JSON.parse(audit[0].metadata_json)).toMatchObject({ role: "admin", actorRole: "owner" });
  });

  it("gives other roles a 403 on what they lack and a 200 on what they hold", async () => {
    await grant("ann", "support");
    await grant("bob", "developer");
    signIn("ann");
    expect((await call(requestsRoute.GET)).status).toBe(200);
    expect((await call(flagsRoute.GET)).status).toBe(403);
    expect((await call(adminsRoute.GET)).status).toBe(403);
    signIn("bob");
    expect((await call(flagsRoute.GET)).status).toBe(200);
    expect((await call(experimentsRoute.GET)).status).toBe(200);
    expect((await call(requestsRoute.GET)).status).toBe(403);
    expect((await call(auditRoute.GET)).status).toBe(200);
  });

  it("keeps a non-admin out with a 404, as before", async () => {
    signIn("bob");
    expect((await call(flagsRoute.GET)).status).toBe(404);
  });

  it("lets only an owner hand out or change roles", async () => {
    await grant("ann", "admin");
    signIn("ann");
    expect((await grant("bob", "viewer")).status).toBe(403);
    signIn("root");
    await grant("bob", "viewer");
    expect(
      (await call(adminRoute.PATCH, { params: { userId: "bob" }, body: { role: "billing" } }))
        .status,
    ).toBe(200);
    expect(
      (
        await rows<{ role: string }>(env, "SELECT role FROM platform_admins WHERE user_id = 'bob'")
      )[0].role,
    ).toBe("billing");
    // The new role takes effect at once, not after the 30 second cache.
    signIn("bob");
    expect((await call(flagsRoute.GET)).status).toBe(403);
  });

  it("will not change your own role or an environment admin's", async () => {
    await grant("ann", "admin");
    expect(
      (await call(adminRoute.PATCH, { params: { userId: "root" }, body: { role: "viewer" } }))
        .status,
    ).toBe(400);
  });
});

describe("flag rules", () => {
  const rule = { enabled: true, rolloutPercent: 100, planIds: [], workspaceIds: [] };

  it("is off when the kill switch is off, whatever else is set", () => {
    expect(
      evaluateFlag("f", { ...rule, enabled: false, workspaceIds: ["w1"] }, { workspaceId: "w1" }),
    ).toBe(false);
  });

  it("limits a beta to its plans, with named workspaces let in regardless", () => {
    const beta = { ...rule, planIds: ["pro"], workspaceIds: ["vip"] };
    expect(evaluateFlag("f", beta, { workspaceId: "a", planId: "pro" })).toBe(true);
    expect(evaluateFlag("f", beta, { workspaceId: "a", planId: "free" })).toBe(false);
    expect(evaluateFlag("f", beta, { workspaceId: "a" })).toBe(false);
    expect(evaluateFlag("f", beta, { workspaceId: "vip", planId: "free" })).toBe(true);
  });

  it("rolls out to a stable share of workspaces", () => {
    const half = { ...rule, rolloutPercent: 50 };
    let on = 0;
    for (let i = 0; i < 2000; i++) {
      const ctx = { workspaceId: `ws-${i}` };
      const a = evaluateFlag("f", half, ctx);
      expect(evaluateFlag("f", half, ctx)).toBe(a);
      if (a) on++;
    }
    expect(on).toBeGreaterThan(900);
    expect(on).toBeLessThan(1100);
    expect(evaluateFlag("f", { ...rule, rolloutPercent: 0 }, { workspaceId: "x" })).toBe(false);
  });

  it("grows a rollout without taking the flag from anyone who had it", () => {
    const at = (p: number, id: string) =>
      evaluateFlag("f", { ...rule, rolloutPercent: p }, { workspaceId: id });
    for (let i = 0; i < 500; i++) if (at(20, `w${i}`)) expect(at(60, `w${i}`)).toBe(true);
  });
});

describe("flags through the console", () => {
  it("creates, enables and evaluates a flag for a plan, and audits it", async () => {
    expect((await call(flagsRoute.POST, { body: { key: "BAD KEY" } })).status).toBe(400);
    expect(
      (
        await call(flagsRoute.POST, {
          body: { key: "ai.beta", planIds: ["pro"], description: "x" },
        })
      ).status,
    ).toBe(200);
    expect((await call(flagsRoute.POST, { body: { key: "ai.beta" } })).status).toBe(409);

    const pro = await flagContext({ userId: "u", workspaceId: "w" });
    pro.planId = "pro";
    expect(await flagEnabled("ai.beta", pro)).toBe(false); // created off

    await call(flagRoute.PATCH, { params: { key: "ai.beta" }, body: { enabled: true } });
    expect(await flagEnabled("ai.beta", pro)).toBe(true);
    expect(await enabledFlags(pro)).toEqual(["ai.beta"]);
    expect(await flagEnabled("ai.beta", { ...pro, planId: "free" })).toBe(false);
    expect(await flagEnabled("nope", pro)).toBe(false);

    await call(flagRoute.PATCH, { params: { key: "ai.beta" }, body: { archived: true } });
    expect(await flagEnabled("ai.beta", pro)).toBe(false);

    const actions = (
      await rows<{ action: string }>(
        env,
        "SELECT action FROM admin_audit_log WHERE target_id = 'ai.beta' ORDER BY created_at, id",
      )
    ).map((r) => r.action);
    expect(actions).toEqual(["flag.create", "flag.enable", "flag.archive"]);
  });
});

describe("experiment assignment", () => {
  const rule = {
    key: "exp",
    status: "running" as const,
    variants: [
      { key: "control", weight: 50 },
      { key: "new", weight: 50 },
    ],
    unit: "workspace" as const,
    planIds: [],
    trafficPercent: 100,
    winner: null,
  };

  it("is sticky and close to the weights", () => {
    const counts: Record<string, number> = { control: 0, new: 0 };
    for (let i = 0; i < 4000; i++) {
      const ctx = { workspaceId: `ws-${i}` };
      const a = assignVariant(rule, ctx);
      expect(assignVariant(rule, ctx)).toEqual(a);
      expect(a.enrolled).toBe(true);
      counts[a.variant]++;
    }
    expect(Math.abs(counts.new - 2000)).toBeLessThan(150);
  });

  it("shows control to anyone outside it, and the winner once concluded", () => {
    expect(assignVariant({ ...rule, status: "draft" }, { workspaceId: "a" })).toEqual({
      variant: "control",
      enrolled: false,
    });
    expect(assignVariant(rule, {}).enrolled).toBe(false);
    expect(
      assignVariant({ ...rule, planIds: ["pro"] }, { workspaceId: "a", planId: "free" }),
    ).toEqual({
      variant: "control",
      enrolled: false,
    });
    expect(
      assignVariant({ ...rule, status: "concluded", winner: "new" }, { workspaceId: "a" }).variant,
    ).toBe("new");
    let enrolled = 0;
    for (let i = 0; i < 2000; i++)
      if (assignVariant({ ...rule, trafficPercent: 25 }, { workspaceId: `w${i}` }).enrolled)
        enrolled++;
    expect(Math.abs(enrolled - 500)).toBeLessThan(90);
  });

  it("calls a real difference significant and noise not", () => {
    expect(
      compareToControl(
        { exposures: 1000, conversions: 100 },
        { exposures: 1000, conversions: 160 },
      ),
    ).toBeLessThan(0.01);
    expect(
      compareToControl({ exposures: 100, conversions: 10 }, { exposures: 100, conversions: 12 }),
    ).toBeGreaterThan(0.5);
    expect(
      compareToControl({ exposures: 0, conversions: 0 }, { exposures: 5, conversions: 1 }),
    ).toBeNull();
    const r = summariseResults(rule.variants, {
      control: { exposures: 100, conversions: 10 },
      new: { exposures: 100, conversions: 20 },
    });
    expect(r[1].lift).toBeCloseTo(1);
    expect(r[0].lift).toBeNull();
  });
});

describe("experiments through the console", () => {
  const make = async () =>
    (
      await call(experimentsRoute.POST, {
        body: {
          key: "banner",
          name: "Banner",
          goal: "upgrade_requested",
          variants: [
            { key: "control", weight: 1 },
            { key: "new", weight: 1 },
          ],
        },
      })
    ).body.experiment as { id: string };

  it("validates variants and refuses to start without a goal", async () => {
    const bad = await call(experimentsRoute.POST, {
      body: { key: "x", name: "X", variants: [{ key: "a", weight: 1 }] },
    });
    expect(bad.status).toBe(400);
    const dup = await call(experimentsRoute.POST, {
      body: {
        key: "y",
        name: "Y",
        variants: [
          { key: "a", weight: 1 },
          { key: "a", weight: 1 },
        ],
      },
    });
    expect(dup.status).toBe(400);
    const noGoal = (
      await call(experimentsRoute.POST, {
        body: {
          key: "z",
          name: "Z",
          variants: [
            { key: "a", weight: 1 },
            { key: "b", weight: 1 },
          ],
        },
      })
    ).body.experiment;
    const start = await call(experimentRoute.POST, {
      params: { id: noGoal.id },
      body: { action: "start" },
    });
    expect(start.status).toBe(400);
  });

  it("runs from draft to a rolled-out winner, counting only people who saw it", async () => {
    const e = await make();
    const ctx = (i: number) => ({ workspaceId: `ws-${i}`, userId: "u", planId: "free" });
    expect(await experimentVariant("banner", ctx(1))).toBe("control"); // draft: control, no counting

    expect(
      (await call(experimentRoute.POST, { params: { id: e.id }, body: { action: "start" } }))
        .status,
    ).toBe(200);
    expect(
      (await call(experimentRoute.PATCH, { params: { id: e.id }, body: { goal: "other" } })).status,
    ).toBe(409);

    localClear();
    for (let i = 0; i < 60; i++) {
      const v = await experimentVariant("banner", ctx(i));
      if (v === "new") await trackExperimentEvent("upgrade_requested", ctx(i));
    }
    await trackExperimentEvent("upgrade_requested", { workspaceId: null }); // unit missing: ignored
    await new Promise((r) => setTimeout(r, 50)); // exposures are written without awaiting

    const got = await call(experimentRoute.GET, { params: { id: e.id } });
    const [control, variant] = got.body.results.rows;
    expect(control.exposures + variant.exposures).toBe(60);
    expect(control.conversions).toBe(0);
    expect(variant.conversions).toBe(variant.exposures);

    await call(experimentRoute.POST, { params: { id: e.id }, body: { action: "pause" } });
    localClear();
    expect(await experimentVariant("banner", ctx(3))).toBe("control");

    const done = await call(experimentRoute.POST, {
      params: { id: e.id },
      body: { action: "conclude", winner: "new", reason: "clear win" },
    });
    expect(done.body.experiment.status).toBe("concluded");
    localClear();
    expect(await experimentVariant("banner", ctx(3))).toBe("new");
    expect(
      (await call(experimentRoute.POST, { params: { id: e.id }, body: { action: "start" } }))
        .status,
    ).toBe(409);
    expect((await call(experimentRoute.DELETE, { params: { id: e.id } })).status).toBe(409);
  });

  it("only deletes drafts", async () => {
    const e = await make();
    expect((await call(experimentRoute.DELETE, { params: { id: e.id } })).status).toBe(200);
    expect((await call(experimentRoute.GET, { params: { id: e.id } })).status).toBe(404);
  });
});
