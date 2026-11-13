import {
  ONBOARDING_STEPS,
  type OnboardingPrefs,
  allStepsDone,
  applyClientPatch,
  doneCount,
  isChecklistVisible,
  isOnboardingActive,
  markStep,
  mergeOnboarding,
  nextStep,
  normalizeOnboarding,
  onboardingForWorkspace,
  starterCheckNeeded,
  starterEligible,
  starterPageId,
} from "@/lib/onboarding";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedPage,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { ensureStarterPage, starterPageCard } = await import("@/server/onboarding/starter");
const { teammateEdits } = await import("@/server/db/queries/pages");
const { workspaceActivity } = await import("@/server/db/queries/activity");
const { requireWorkspaceContext } = await import("@/server/tenancy/context");
const prefsRoute = await import("@app/api/me/prefs/route");

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";
const T2 = "2026-01-03T00:00:00.000Z";

const started = (extra: Partial<OnboardingPrefs> = {}): OnboardingPrefs => ({
  ...normalizeOnboarding({ startedAt: T0 }),
  ...extra,
});

describe("normalizeOnboarding", () => {
  it("falls back to an empty, unstarted state for junk", () => {
    for (const junk of [null, undefined, 3, "x", [], { steps: "nope", starter: [] }]) {
      const prefs = normalizeOnboarding(junk);
      expect(prefs).toEqual({ steps: {}, starter: {}, updatedAt: 0 });
      expect(isOnboardingActive(prefs)).toBe(false);
    }
  });

  it("keeps known steps with real timestamps and drops everything else", () => {
    const prefs = normalizeOnboarding({
      startedAt: T0,
      dismissedAt: "yesterday-ish",
      steps: { search: T1, slash: "soon", bogus: T1, share: 42 },
      starter: {
        ws1: { pageId: "01M7A50SHDGBYBS39V8ADG3K0X", createdAt: T0 },
        ws2: { pageId: null, createdAt: T0 },
        'bad"key': { pageId: null, createdAt: T0 },
        ws3: { pageId: "x", createdAt: "never" },
        ws4: { pageId: "a b", createdAt: T0 },
      },
      updatedAt: -5,
      extra: true,
    });
    expect(prefs).toEqual({
      startedAt: T0,
      steps: { search: T1 },
      starter: {
        ws1: { pageId: "01M7A50SHDGBYBS39V8ADG3K0X", createdAt: T0 },
        ws2: { pageId: null, createdAt: T0 },
        ws4: { pageId: null, createdAt: T0 },
      },
      updatedAt: 0,
    });
  });

  it("sends the browser only this workspace's starter page", () => {
    const value = {
      startedAt: T0,
      starter: { a: { pageId: "p1", createdAt: T0 }, b: { pageId: "p2", createdAt: T0 } },
    };
    expect(onboardingForWorkspace(value, "a").starter).toEqual({
      a: { pageId: "p1", createdAt: T0 },
    });
    expect(onboardingForWorkspace(value, "c").starter).toEqual({});
    expect(starterPageId(onboardingForWorkspace(value, "a"), "a")).toBe("p1");
  });
});

describe("step logic", () => {
  it("counts, orders and finishes the five steps", () => {
    let prefs = started();
    expect(isChecklistVisible(prefs)).toBe(true);
    expect(nextStep(prefs)).toBe("search");
    prefs = markStep(prefs, "page", T1, 1);
    expect(doneCount(prefs)).toBe(1);
    expect(nextStep(prefs)).toBe("search");
    for (const step of ONBOARDING_STEPS) prefs = markStep(prefs, step, T2, 2);
    expect(prefs.steps.page).toBe(T1);
    expect(allStepsDone(prefs)).toBe(true);
    expect(prefs.completedAt).toBe(T2);
    expect(isOnboardingActive(prefs)).toBe(false);
    expect(isChecklistVisible(prefs)).toBe(false);
    expect(nextStep(prefs)).toBeNull();
  });

  it("is a no-op before onboarding starts, after it ends and for a step already done", () => {
    const unstarted = normalizeOnboarding({});
    expect(markStep(unstarted, "search", T1, 1)).toBe(unstarted);
    const done = started({ completedAt: T1 });
    expect(markStep(done, "search", T1, 1)).toBe(done);
    const once = markStep(started(), "search", T1, 1);
    expect(markStep(once, "search", T2, 2)).toBe(once);
  });

  it("keeps noticing steps while the card is hidden, but hides the card", () => {
    const hidden = started({ dismissedAt: T1 });
    expect(isChecklistVisible(hidden)).toBe(false);
    expect(isOnboardingActive(hidden)).toBe(true);
    expect(markStep(hidden, "share", T2, 3).steps.share).toBe(T2);
  });
});

describe("merging copies", () => {
  it("takes the server's start and starter pages, unions steps and keeps the earlier time", () => {
    const server = started({
      steps: { search: T2 },
      starter: { ws: { pageId: "p", createdAt: T0 } },
      updatedAt: 5,
    });
    const local = normalizeOnboarding({
      steps: { search: T1, icon: T2 },
      starter: { other: { pageId: "q", createdAt: T0 } },
      updatedAt: 3,
    });
    const merged = mergeOnboarding(server, local);
    expect(merged.startedAt).toBe(T0);
    expect(merged.starter).toEqual(server.starter);
    expect(merged.steps).toEqual({ search: T1, icon: T2 });
    expect(merged.updatedAt).toBe(5);
  });

  it("follows the newer copy for hiding, and a finished onboarding never comes back", () => {
    const server = started({ dismissedAt: T1, updatedAt: 5 });
    const shownAgainLocally = started({ updatedAt: 9 });
    expect(mergeOnboarding(server, shownAgainLocally).dismissedAt).toBeUndefined();
    const staleLocal = started({ updatedAt: 1 });
    expect(mergeOnboarding(server, staleLocal).dismissedAt).toBe(T1);
    expect(
      mergeOnboarding(started({ updatedAt: 9 }), started({ completedAt: T2 })).completedAt,
    ).toBe(T2);
  });

  it("lets a client tick steps, hide and finish, but never set its start or starter pages", () => {
    const stored = started({
      starter: { ws: { pageId: "p", createdAt: T0 } },
      steps: { search: T1 },
      updatedAt: 10,
    });
    const next = applyClientPatch(stored, {
      steps: { page: T2 },
      dismissedAt: T2,
      updatedAt: 11,
      ...({ startedAt: T2, starter: { ws: { pageId: "evil", createdAt: T2 } } } as object),
    });
    expect(next.startedAt).toBe(T0);
    expect(next.starter).toEqual(stored.starter);
    expect(next.steps).toEqual({ search: T1, page: T2 });
    expect(next.dismissedAt).toBe(T2);
    expect(next.updatedAt).toBe(11);
    expect(
      applyClientPatch(next, { dismissedAt: null, updatedAt: 12 }).dismissedAt,
    ).toBeUndefined();
    // A stale tab cannot undo a newer hide, but its steps still count.
    const stale = applyClientPatch(next, { dismissedAt: null, steps: { icon: T2 }, updatedAt: 3 });
    expect(stale.dismissedAt).toBe(T2);
    expect(stale.steps.icon).toBe(T2);
    expect(applyClientPatch(started({ completedAt: T1 }), { completedAt: null }).completedAt).toBe(
      T1,
    );
  });
});

describe("starter eligibility", () => {
  it("checks only members without a recorded decision, and never while inspecting", () => {
    expect(starterCheckNeeded({ flag: undefined, role: "member", inspecting: false })).toBe(true);
    expect(starterCheckNeeded({ flag: undefined, role: "owner", inspecting: false })).toBe(true);
    expect(starterCheckNeeded({ flag: undefined, role: "guest", inspecting: false })).toBe(false);
    expect(starterCheckNeeded({ flag: undefined, role: "member", inspecting: true })).toBe(false);
    expect(
      starterCheckNeeded({
        flag: { pageId: null, createdAt: T0 },
        role: "member",
        inspecting: false,
      }),
    ).toBe(false);
  });

  it("gives a page only to someone who has never opened or created a page there", () => {
    expect(starterEligible({ hasVisits: false, hasCreatedPages: false })).toBe(true);
    expect(starterEligible({ hasVisits: true, hasCreatedPages: false })).toBe(false);
    expect(starterEligible({ hasVisits: false, hasCreatedPages: true })).toBe(false);
  });
});

describe("the Getting started page", () => {
  let env: TestEnv;

  const prefsOf = async (userId: string) => {
    const [row] = await rows<{ prefs_json: string | null }>(
      env,
      "SELECT prefs_json FROM users WHERE id = ?",
      [userId],
    );
    return row?.prefs_json ? JSON.parse(row.prefs_json) : {};
  };

  const contextFor = async (userId: string) => {
    signIn(userId);
    return requireWorkspaceContext();
  };

  beforeEach(async () => {
    env = installTestEnv();
    await seedUser(env, "nova", "member");
    await seedUser(env, "olga", "owner");
    await seedUser(env, "gwen", "guest");
    await env.DB.prepare("UPDATE users SET prefs_json = ? WHERE id = 'nova'")
      .bind(JSON.stringify({ sidebar: { density: "compact" } }))
      .run();
  });

  it("is created once for a new member, even when two tabs load at the same moment", async () => {
    const ctx = await contextFor("nova");
    const [a, b] = await Promise.all([ensureStarterPage(ctx), ensureStarterPage(ctx)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(await ensureStarterPage(ctx)).toBeNull();

    const pages = await rows<any>(
      env,
      "SELECT id, title, parent_type, icon_json, cover_json FROM pages WHERE created_by = 'nova' AND kind = 'page' AND parent_type = 'workspace_private'",
    );
    expect(pages).toHaveLength(1);
    const page = pages[0];
    expect(page.id).toBe(a ?? b);
    expect(page.title).toBe("Getting started");
    expect(JSON.parse(page.icon_json)).toEqual({ type: "emoji", emoji: "👋" });
    expect(JSON.parse(page.cover_json)).toMatchObject({ type: "gradient" });

    const prefs = await prefsOf("nova");
    expect(prefs.sidebar).toEqual({ density: "compact" });
    expect(prefs.onboarding.startedAt).toBeTruthy();
    expect(prefs.onboarding.starter[DEFAULT_WORKSPACE].pageId).toBe(page.id);

    const [doc] = await rows<any>(
      env,
      "SELECT snapshot_json, plain_text FROM page_documents WHERE page_id = ?",
      [page.id],
    );
    const blocks = JSON.parse(doc.snapshot_json);
    expect(blocks[0].content[0].text).toBe(
      "This page is yours and only you can see it. Try anything here; you can't break it.",
    );
    expect(doc.plain_text).toContain("The basics");
    const board = blocks.find((block: any) => block.type === "childDatabase");
    expect(board.props.databaseId).not.toMatch(/^\$/);
    const tasks = await rows<any>(
      env,
      "SELECT title FROM pages WHERE parent_id = ? AND parent_type = 'database' ORDER BY title",
      [board.props.databaseId],
    );
    expect(tasks.map((t) => t.title)).toEqual([
      "Explore Easel",
      "Invite your team",
      "Make your first page",
    ]);

    // Made by Easel, not by Nova: nothing shows as a teammate's edit or in the Updates feed.
    const generated = await rows<any>(
      env,
      "SELECT last_edited_by FROM pages WHERE id = ? OR parent_id = ? OR parent_id = ?",
      [page.id, page.id, board.props.databaseId],
    );
    expect(generated).toHaveLength(5);
    expect(generated.every((p) => p.last_edited_by === null)).toBe(true);
    expect(await teammateEdits("olga", DEFAULT_WORKSPACE, 24)).toEqual([]);
    expect(
      (await workspaceActivity(DEFAULT_WORKSPACE, 100)).filter((a: any) => a.actor_id === "nova"),
    ).toEqual([]);
    expect(await rows(env, "SELECT id FROM property_history WHERE actor_id = 'nova'")).toHaveLength(
      0,
    );

    expect(await starterPageCard("nova", DEFAULT_WORKSPACE)).toMatchObject({ id: page.id });
    await env.DB.prepare("UPDATE pages SET archived = 1 WHERE id = ?").bind(page.id).run();
    expect(await starterPageCard("nova", DEFAULT_WORKSPACE)).toBeNull();
  });

  it("is not created for existing members, and the check is recorded so it runs once", async () => {
    await seedPage(env, "seen", { teamspaceId: null, createdBy: "olga" });
    await env.DB.prepare(
      "INSERT INTO page_visits (user_id, page_id, visited_at) VALUES ('nova', 'seen', ?)",
    )
      .bind(T0)
      .run();
    expect(await ensureStarterPage(await contextFor("nova"))).toBeNull();
    expect((await prefsOf("nova")).onboarding.starter[DEFAULT_WORKSPACE]).toMatchObject({
      pageId: null,
    });
    expect((await prefsOf("nova")).onboarding.startedAt).toBeUndefined();

    // Olga created a page but never opened one: still an existing member.
    expect(await ensureStarterPage(await contextFor("olga"))).toBeNull();
    const made = await rows(env, "SELECT id FROM pages WHERE title = 'Getting started'");
    expect(made).toHaveLength(0);
  });

  it("is not created for guests", async () => {
    expect(await ensureStarterPage(await contextFor("gwen"))).toBeNull();
    expect((await prefsOf("gwen")).onboarding).toBeUndefined();
  });
});

describe("onboarding prefs over the API", () => {
  let env: TestEnv;

  beforeEach(async () => {
    env = installTestEnv();
    await seedUser(env, "nova", "member");
    await env.DB.prepare("UPDATE users SET prefs_json = ? WHERE id = 'nova'")
      .bind(
        JSON.stringify({
          onboarding: {
            startedAt: T0,
            starter: { [DEFAULT_WORKSPACE]: { pageId: "p", createdAt: T0 } },
          },
        }),
      )
      .run();
    signIn("nova");
  });

  const patch = (body: unknown) => call(prefsRoute.PATCH, { method: "PATCH", body });

  it("saves steps and hiding, ignores the server-owned fields and keeps other prefs", async () => {
    await patch({ sidebar: { density: "compact" } });
    const res = await patch({
      onboarding: {
        steps: { search: T1 },
        dismissedAt: T1,
        updatedAt: 4,
        startedAt: T2,
        starter: { [DEFAULT_WORKSPACE]: { pageId: "evil", createdAt: T2 } },
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.onboarding).toMatchObject({
      startedAt: T0,
      dismissedAt: T1,
      steps: { search: T1 },
      starter: { [DEFAULT_WORKSPACE]: { pageId: "p", createdAt: T0 } },
    });
    expect(res.body.sidebar.density).toBe("compact");

    const shown = await patch({
      onboarding: { dismissedAt: null, steps: { page: T2 }, updatedAt: 5 },
    });
    expect(shown.body.onboarding.dismissedAt).toBeUndefined();
    expect(shown.body.onboarding.steps).toEqual({ search: T1, page: T2 });
    expect((await call(prefsRoute.GET)).body.onboarding.steps).toEqual({ search: T1, page: T2 });
  });

  it("rejects unknown steps", async () => {
    expect((await patch({ onboarding: { steps: { teleport: T1 } } })).status).toBe(400);
  });
});
