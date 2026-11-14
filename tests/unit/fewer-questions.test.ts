import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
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

const commentRoute = await import("@app/api/comments/[commentId]/route");
const restoreRoute = await import("@app/api/comments/[commentId]/restore/route");
const pageComments = await import("@app/api/pages/[pageId]/comments/route");
const prefsRoute = await import("@app/api/me/prefs/route");
const { movePlaces } = await import("@/server/db/queries/move-places");
const { viewerFormat } = await import("@/server/user-format");
const { getPrefs } = await import("@/server/db/queries/notifications");
const { setRequestCookies } = await import("./support/next-headers");
const personal = await import("@/lib/personal-format");
const { setActiveFormat } = await import("@/lib/active-format");
const date = await import("@/database/properties/date");
const { shareRoleFrom } = await import("@/lib/last-choice");
const { canRejoinAsBefore, leaveDescription } = await import("@/lib/teamspace-leave");
const { iconFromWords } = await import("@/lib/suggest-icon");

let env: TestEnv;

const text = (value: string) => [{ type: "text", text: value, styles: {} }];

async function exec(sql: string, params: unknown[] = []) {
  await env.DB.prepare(sql)
    .bind(...params)
    .run();
}

beforeEach(async () => {
  env = installTestEnv();
  setRequestCookies({});
  await seedUser(env, "olivia", "owner");
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedTeamspace(env, "ts-open", { members: { alice: "editor", bob: "editor" } });
  await seedTeamspace(env, "ts-private", { access: "private", members: { olivia: "owner" } });
  await seedPage(env, "open-page", { teamspaceId: "ts-open" });
});

describe("comment delete is undoable", () => {
  const post = (body: unknown[], extra: Record<string, unknown> = {}) =>
    call(pageComments.POST, { params: { pageId: "open-page" }, body: { body, ...extra } });
  const remove = (id: string) =>
    call(commentRoute.DELETE, { method: "DELETE", params: { commentId: id } });
  const restore = (id: string) => call(restoreRoute.POST, { params: { commentId: id } });
  const live = async () =>
    (
      await rows<{ id: string }>(
        env,
        "SELECT id FROM comments WHERE deleted_at IS NULL ORDER BY created_at",
      )
    ).map((r) => r.id);

  it("brings a thread back with the replies deleted with it, not ones deleted before", async () => {
    signIn("alice");
    const root = (await post(text("root"))).body.comment;
    const keep = (await post(text("reply one"), { threadId: root.threadId })).body.comment;
    const gone = (await post(text("reply two"), { threadId: root.threadId })).body.comment;
    expect((await remove(gone.id)).status).toBe(200);
    // Deleted well before the thread was.
    await exec("UPDATE comments SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", [
      gone.id,
    ]);
    expect((await remove(root.id)).status).toBe(200);
    expect(await live()).toEqual([]);

    expect((await restore(root.id)).status).toBe(200);
    expect(await live()).toEqual([root.id, keep.id]);
  });

  it("restores a single reply, but not into a deleted thread", async () => {
    signIn("alice");
    const root = (await post(text("root"))).body.comment;
    const reply = (await post(text("reply"), { threadId: root.threadId })).body.comment;
    await remove(reply.id);
    expect((await restore(reply.id)).status).toBe(200);
    expect(await live()).toEqual([root.id, reply.id]);

    await remove(reply.id);
    await exec("UPDATE comments SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = ?", [
      reply.id,
    ]);
    await remove(root.id);
    expect((await restore(reply.id)).status).toBe(404);
  });

  it("is limited to the people who could delete it", async () => {
    signIn("alice");
    const root = (await post(text("mine"))).body.comment;
    await remove(root.id);
    signIn("bob");
    expect((await restore(root.id)).status).toBe(403);
    signIn("alice");
    expect((await restore(root.id)).status).toBe(200);
    expect((await restore(root.id)).status).toBe(404);
  });

  it("stops after a day", async () => {
    signIn("alice");
    const root = (await post(text("old"))).body.comment;
    await remove(root.id);
    await exec("UPDATE comments SET deleted_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", [
      root.id,
    ]);
    expect((await restore(root.id)).status).toBe(404);
  });
});

describe("move places", () => {
  const visit = (userId: string, pageId: string, minutesAgo: number) =>
    exec("INSERT OR REPLACE INTO page_visits (user_id, page_id, visited_at) VALUES (?, ?, ?)", [
      userId,
      pageId,
      new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    ]);

  beforeEach(async () => {
    await seedPage(env, "a", { teamspaceId: "ts-open", title: "A" });
    await seedPage(env, "b", { parentType: "page", parentId: "a", teamspaceId: "ts-open" });
    await seedPage(env, "c", { parentType: "page", parentId: "b", teamspaceId: "ts-open" });
    await seedPage(env, "c-child", { parentType: "page", parentId: "c", teamspaceId: "ts-open" });
    await seedPage(env, "d", { createdBy: "alice", title: "Notes" });
    await seedPage(env, "e", { teamspaceId: "ts-open", title: "Often" });
    await seedPage(env, "secret", { teamspaceId: "ts-private", title: "Secret" });
  });

  it("offers where you are, one level out, then the pages you visit most", async () => {
    await visit("alice", "e", 5);
    await visit("alice", "secret", 4);
    await visit("alice", "c-child", 3);
    const places = await movePlaces({ id: "alice" } as any, "ws-default", {
      moving: ["c"],
      here: "d",
      now: new Date(),
    });
    expect(places.context.map((p) => `${p.kind}:${p.id}`)).toEqual([
      "page:d",
      "page:a",
      "teamspace:ts-open",
    ]);
    // Never a page you can't open, nor one inside what is moving.
    expect(places.frequent.map((p) => p.id)).toEqual(["e"]);
    expect(places.context[0]).toMatchObject({ title: "Notes", path: "" });
  });

  it("skips the open page when it is the one being moved", async () => {
    const places = await movePlaces({ id: "alice" } as any, "ws-default", {
      moving: ["b"],
      here: "b",
      now: new Date(),
    });
    expect(places.context.map((p) => `${p.kind}:${p.id}`)).toEqual(["teamspace:ts-open"]);
  });
});

describe("personal date and time settings", () => {
  afterEach(() => {
    setActiveFormat(null);
    vi.unstubAllGlobals();
  });

  it("keeps only what it understands", () => {
    expect(
      personal.normalizeFormatPrefs({
        timeZone: "Mars/Olympus",
        weekStart: 2,
        clock: "24",
        dateOrder: "ymd",
      }),
    ).toEqual({ clock: "24", dateOrder: "ymd" });
    expect(personal.normalizeFormatPrefs(null)).toEqual({});
  });

  it("resolves Automatic from the browser and lets a choice win", () => {
    const us = personal.resolveFormat({}, { timeZone: "America/New_York", locale: "en-US" });
    expect(us).toMatchObject({
      timeZone: "America/New_York",
      weekStart: 0,
      clock: "12",
      dateOrder: "mdy",
    });
    expect(us.chosen).toEqual({
      timeZone: false,
      weekStart: false,
      clock: false,
      dateOrder: false,
    });
    const mine = personal.resolveFormat(
      { timeZone: "Europe/London", clock: "24", weekStart: 1 },
      { timeZone: "America/New_York", locale: "en-US" },
    );
    expect(mine).toMatchObject({ timeZone: "Europe/London", clock: "24", weekStart: 1 });
    expect(mine.chosen.timeZone).toBe(true);
    // Nothing reported yet: UTC and the workspace's week.
    expect(personal.resolveFormat({}, {}, { weekStart: 0 })).toMatchObject({
      timeZone: "UTC",
      weekStart: 0,
    });
  });

  it("drives the date helpers in the browser, and never on the server", () => {
    const format = personal.resolveFormat(
      { timeZone: "Asia/Tokyo", clock: "24", dateOrder: "ymd", weekStart: 0 },
      { locale: "en-US" },
    );
    setActiveFormat(format);
    expect(date.viewerTimezone()).not.toBe("Asia/Tokyo");
    vi.stubGlobal("window", {});
    setActiveFormat(format);
    expect(date.viewerTimezone()).toBe("Asia/Tokyo");
    expect(date.localeUses12Hour()).toBe(false);
    expect(date.localeUses12Hour("en-US")).toBe(true);
    expect(date.localeDateOrder()).toBe("ymd");
    expect(date.localeWeekStart()).toBe(0);
    expect(
      date.formatDateValue(
        { start: "2026-11-14T13:05:00.000Z", hasTime: true },
        { dateFormat: "default", timeFormat: "default" },
      ),
    ).toBe("2026-11-14 22:05");
  });

  it("is saved by the prefs route, follows the cookies, and moves the digest zone", async () => {
    signIn("alice");
    setRequestCookies({ "easel-tz": "America%2FChicago", "easel-locale": "en-US" });
    const auto = await viewerFormat("alice");
    expect(auto.format).toMatchObject({ timeZone: "America/Chicago", clock: "12" });
    expect(auto.zoneKnown).toBe(true);

    const bad = await call(prefsRoute.PATCH, {
      method: "PATCH",
      body: { format: { timeZone: "Nowhere/Land" } },
    });
    expect(bad.status).toBe(400);

    const saved = await call(prefsRoute.PATCH, {
      method: "PATCH",
      body: { format: { timeZone: "Europe/Paris", clock: "24", weekStart: null } },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.format).toEqual({ timeZone: "Europe/Paris", clock: "24" });
    expect((await getPrefs("alice")).timezone).toBe("Europe/Paris");
    const after = await viewerFormat("alice");
    expect(after.format).toMatchObject({ timeZone: "Europe/Paris", clock: "24", weekStart: 0 });

    // Back to Automatic: the digest follows the browser's zone again.
    await call(prefsRoute.PATCH, { method: "PATCH", body: { format: { timeZone: null } } });
    expect((await getPrefs("alice")).timezone).toBe("America/Chicago");
  });
});

describe("remembered choices and rules", () => {
  it("never gives more than Can edit in one click, nor more than last time", () => {
    expect(shareRoleFrom(null)).toBe("edit");
    expect(shareRoleFrom("view")).toBe("view");
    expect(shareRoleFrom("comment")).toBe("comment");
    expect(shareRoleFrom("full")).toBe("edit");
  });

  it("only leaves without asking when rejoining gives back exactly what you had", () => {
    const open = { teamspace: { access: "open", defaultRole: "editor" } };
    expect(canRejoinAsBefore({ ...open, myRole: "editor" })).toBe(true);
    expect(canRejoinAsBefore({ ...open, myRole: "viewer" })).toBe(false);
    expect(canRejoinAsBefore({ ...open, myRole: "owner" })).toBe(false);
    expect(
      canRejoinAsBefore({
        teamspace: { access: "closed", defaultRole: "editor" },
        myRole: "editor",
      }),
    ).toBe(false);
    expect(canRejoinAsBefore(null)).toBe(false);
    expect(leaveDescription({ ...open, myRole: "viewer" })).toContain("as an editor");
    expect(
      leaveDescription({
        teamspace: { access: "private", defaultRole: "editor" },
        myRole: "viewer",
      }),
    ).toContain("Someone has to add you again");
  });

  it("names a teamspace's icon only when its name says what it is", () => {
    expect(iconFromWords("Design")).toBe("🎨");
    expect(iconFromWords("Engineering roadmap")).toBe("🗺️");
    expect(iconFromWords("Blue team")).toBe("👥");
    expect(iconFromWords("Zebra")).toBeNull();
  });
});

describe("duplicate names", () => {
  it("names an untitled page's copy the way the page shows, never just “ (copy)”", async () => {
    const { duplicatePage } = await import("@/server/db/queries/pages");
    await seedPage(env, "untitled", { createdBy: "alice", title: "" });
    await seedPage(env, "blank", { createdBy: "alice", title: "" });
    await seedPage(env, "named", { createdBy: "alice", title: "Plan" });
    await exec("UPDATE pages SET first_line = 'Shopping list' WHERE id = 'untitled'");
    expect((await duplicatePage("untitled", "alice")).title).toBe("Shopping list (copy)");
    expect((await duplicatePage("blank", "alice")).title).toBe("Untitled (copy)");
    expect((await duplicatePage("named", "alice")).title).toBe("Plan (copy)");
  });
});
