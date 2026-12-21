import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkedSources } from "../../src/ui/calendar/model";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  call,
  installTestEnv,
  rows,
  seedMembership,
  seedTeamspace,
  seedUser,
  seedWorkspace,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { localClear } = await import("@/server/cache/local");
const { createDatabase, createProperty } = await import("@/server/db/queries/properties");
const { createView } = await import("@/server/db/queries/views");
const { createRow } = await import("@/server/db/queries/row-writes");
const { publishPage } = await import("@/server/db/queries/shares");
const { deletePagePermanently } = await import("@/server/db/queries/pages");
const { purgeWorkspaceStep } = await import("@/server/admin/purge");
const { buildCalendar, escapeText, foldLine } = await import("@/server/calendar/ics");
const { generateFeedToken, hashFeedToken, tokenFromSegment } = await import(
  "@/server/calendar/tokens"
);
const { createFeed, feedByToken, revokeFeed, serveFeed, listFeeds } = await import(
  "@/server/calendar/feeds"
);
const { dateRangeOf } = await import("@/server/calendar/events");
const { applyMove, gridFor, layoutBars, layoutDay, place, weekStart } = await import(
  "@/ui/calendar/model"
);
const { GET: calendarRoute } = await import("@app/api/calendar/route");
const { GET: icsRoute } = await import("@app/api/ics/[token]/route");
const { POST: feedsPost } = await import("@app/api/calendar/feeds/route");
const { DELETE: feedDelete } = await import("@app/api/calendar/feeds/[feedId]/route");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";
const DAY = 86400000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

const asUser = (id: string) =>
  ({
    id,
    discordId: `d-${id}`,
    username: id,
    globalName: null,
    avatarUrl: null,
    email: null,
    color: "#000000",
    banned: false,
  }) as never;

let env: TestEnv;

type Built = { databaseId: string; viewId: string; dateId: string };

const buildDatabase = async (
  title: string,
  teamspaceId: string,
  actor = "abe",
  workspaceId?: string,
): Promise<Built> => {
  const { databaseId, viewId } = await createDatabase({
    parentType: "teamspace",
    parentId: teamspaceId,
    title,
    actorId: actor,
    workspaceId,
    layout: "calendar",
  });
  const dateId = (await createProperty({ databaseId, name: "When", type: "date", actorId: actor }))
    .id;
  return { databaseId, viewId, dateId };
};

const addRow = (
  b: Built,
  title: string,
  start: string,
  extra: { end?: string; hasTime?: boolean } = {},
  actor = "abe",
) =>
  createRow({
    databaseId: b.databaseId,
    title,
    actorId: actor,
    values: { [b.dateId]: { start, end: extra.end ?? null, hasTime: extra.hasTime ?? false } },
  });

const apiEvents = async (sources: string, userId = "amy") => {
  signIn(userId);
  const from = new Date(Date.now() - 30 * DAY).toISOString();
  const to = new Date(Date.now() + 30 * DAY).toISOString();
  return call(calendarRoute, {
    path: `/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&sources=${encodeURIComponent(sources)}`,
  });
};

const fetchIcs = async (token: string) => {
  signIn(null);
  const response = await icsRoute(new Request(`http://localhost/api/ics/${token}.ics`), {
    params: Promise.resolve({ token: `${token}.ics` }),
  });
  return { status: response.status, response, text: await response.text() };
};

beforeEach(async () => {
  env = installTestEnv();
  await seedWorkspace(env, B, { slug: "beta" });
  await seedUser(env, "abe", "owner");
  await seedUser(env, "amy", "member");
  await seedUser(env, "eve", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "a-open", { access: "open", defaultRole: "editor" });
  await seedTeamspace(env, "a-secret", { access: "private", members: { abe: "owner" } });
  await seedTeamspace(env, "b-open", { workspaceId: B });
  signIn(null);
});

describe("ics serialisation", () => {
  it("folds lines at 75 octets without splitting characters", () => {
    const long = `SUMMARY:${"a".repeat(200)}`;
    const folded = foldLine(long);
    const lines = folded.split("\r\n");
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    for (const line of lines.slice(1)) expect(line.startsWith(" ")).toBe(true);
    expect(lines.map((l, i) => (i ? l.slice(1) : l)).join("")).toBe(long);

    const wide = foldLine(`SUMMARY:${"é€😀".repeat(60)}`);
    const wideLines = wide.split("\r\n");
    for (const line of wideLines)
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(wideLines.map((l, i) => (i ? l.slice(1) : l)).join("")).toBe(
      `SUMMARY:${"é€😀".repeat(60)}`,
    );
    expect(foldLine("SHORT:line")).toBe("SHORT:line");
  });

  it("escapes commas, semicolons, backslashes and newlines", () => {
    expect(escapeText("a,b;c\\d\ne\r\nf")).toBe("a\\,b\\;c\\\\d\\ne\\nf");
  });

  it("emits all-day events with an exclusive end date", () => {
    const single = buildCalendar({
      name: "Cal",
      now: new Date("2026-05-01T10:00:00.000Z"),
      events: [
        {
          uid: "r1@easel.test",
          summary: "One",
          start: "2026-06-10",
          end: "2026-06-10",
          allDay: true,
        },
        {
          uid: "r2@easel.test",
          summary: "Span",
          start: "2026-06-30",
          end: "2026-07-02",
          allDay: true,
        },
      ],
    });
    expect(single).toContain("DTSTART;VALUE=DATE:20260610\r\nDTEND;VALUE=DATE:20260611\r\n");
    expect(single).toContain("DTSTART;VALUE=DATE:20260630\r\nDTEND;VALUE=DATE:20260703\r\n");
  });

  it("emits timed events in UTC with stable metadata", () => {
    const out = buildCalendar({
      name: "Team, events",
      now: new Date("2026-05-01T10:00:00.000Z"),
      events: [
        {
          uid: "row1@easel.test",
          summary: "Sync; weekly",
          start: "2026-06-10T09:30:00.000Z",
          end: "2026-06-10T10:15:00.000Z",
          allDay: false,
          url: "https://easel.test/row1",
          lastModified: "2026-05-02T08:00:00.000Z",
        },
      ],
    });
    expect(out.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(out.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(out).not.toMatch(/[^\r]\n/);
    expect(out).toContain("X-WR-CALNAME:Team\\, events\r\n");
    expect(out).toContain("UID:row1@easel.test\r\n");
    expect(out).toContain("DTSTAMP:20260501T100000Z\r\n");
    expect(out).toContain("DTSTART:20260610T093000Z\r\n");
    expect(out).toContain("DTEND:20260610T101500Z\r\n");
    expect(out).toContain("SUMMARY:Sync\\; weekly\r\n");
    expect(out).toContain("URL:https://easel.test/row1\r\n");
    expect(out).toContain("LAST-MODIFIED:20260502T080000Z\r\n");
  });

  it("reads date values as all-day or timed ranges", () => {
    expect(dateRangeOf({ start: "2026-06-10T00:00:00.000Z", hasTime: false })).toEqual({
      start: "2026-06-10",
      end: "2026-06-10",
      allDay: true,
    });
    expect(
      dateRangeOf({
        start: "2026-06-10T09:00:00.000Z",
        end: "2026-06-10T10:00:00.000Z",
        hasTime: true,
      }),
    ).toEqual({
      start: "2026-06-10T09:00:00.000Z",
      end: "2026-06-10T10:00:00.000Z",
      allDay: false,
    });
    expect(dateRangeOf(null)).toBeNull();
  });
});

describe("feed tokens", () => {
  it("generates 32 random bytes as base64url and hashes them", async () => {
    const a = generateFeedToken();
    const b = generateFeedToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(await hashFeedToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenFromSegment(`${a}.ics`)).toBe(a);
    expect(tokenFromSegment("short.ics")).toBeNull();
  });

  it("stores only the hash and finds the feed by token", async () => {
    const b = await buildDatabase("Events", "a-open");
    const created = await createFeed({
      workspaceId: A,
      user: asUser("amy"),
      viewId: b.viewId,
      kind: "private",
    });
    const token = created.url.split("/api/ics/")[1]!.replace(".ics", "");
    const stored = await rows<Record<string, unknown>>(env, "SELECT * FROM calendar_feeds");
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored[0])).not.toContain(token);
    expect(stored[0]!.token_hash).toBe(await hashFeedToken(token));
    expect(stored[0]!.workspace_id).toBe(A);
    expect((await feedByToken(token))?.id).toBe(created.id);
    expect(await feedByToken(generateFeedToken())).toBeNull();
  });

  it("returns 404 after a token is revoked or rotated", async () => {
    const b = await buildDatabase("Events", "a-open");
    await addRow(b, "Launch", day(2));
    const first = await createFeed({
      workspaceId: A,
      user: asUser("amy"),
      viewId: b.viewId,
      kind: "private",
    });
    const token = first.token;
    expect((await fetchIcs(token)).status).toBe(200);
    const again = await createFeed({
      workspaceId: A,
      user: asUser("amy"),
      viewId: b.viewId,
      kind: "private",
    });
    expect((await fetchIcs(token)).status).toBe(404);
    expect((await fetchIcs(again.token)).status).toBe(200);
    await revokeFeed({ workspaceId: A, userId: "amy", feedId: again.id, admin: false });
    expect((await fetchIcs(again.token)).status).toBe(404);
    expect(await feedByToken(again.token)).toBeNull();
  });
});

describe("private feeds", () => {
  it("serves the creator's rows with headers", async () => {
    const b = await buildDatabase("Events, all", "a-open");
    await addRow(b, "Kickoff, big; day", day(3), { end: day(4) });
    await addRow(b, "Standup", `${day(5)}T09:00:00.000Z`, {
      end: `${day(5)}T09:30:00.000Z`,
      hasTime: true,
    });
    const feed = await createFeed({
      workspaceId: A,
      user: asUser("amy"),
      viewId: b.viewId,
      kind: "private",
    });
    const out = await fetchIcs(feed.token);
    expect(out.status).toBe(200);
    expect(out.response.headers.get("content-type")).toContain("text/calendar");
    expect(out.response.headers.get("cache-control")).toBe("private, max-age=300");
    expect(out.text).toContain("SUMMARY:Kickoff\\, big\\; day");
    expect(out.text).toContain("SUMMARY:Standup");
    expect(out.text).toContain(`DTEND;VALUE=DATE:${day(5).replace(/-/g, "")}`);
    expect(out.text.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(out.text).toMatch(/UID:[0-9A-Z]{26}@localhost/);
  });

  it("follows the creator's current permissions", async () => {
    const b = await buildDatabase("Team plan", "a-open");
    await addRow(b, "Visible now", day(2));
    const feed = await createFeed({
      workspaceId: A,
      user: asUser("amy"),
      viewId: b.viewId,
      kind: "private",
    });
    expect((await fetchIcs(feed.token)).text).toContain("SUMMARY:Visible now");

    await env.DB.prepare("UPDATE teamspaces SET access = 'private' WHERE id = 'a-open'").run();
    localClear();
    const after = await fetchIcs(feed.token);
    expect(after.status).toBe(200);
    expect(after.text).not.toContain("BEGIN:VEVENT");
  });

  it("stops working when membership or the workspace is not active", async () => {
    const b = await buildDatabase("Events", "a-open");
    await addRow(b, "Launch", day(2));
    const feed = await createFeed({
      workspaceId: A,
      user: asUser("amy"),
      viewId: b.viewId,
      kind: "private",
    });
    expect((await fetchIcs(feed.token)).status).toBe(200);

    await seedMembership(env, A, "amy", "member", "suspended");
    expect((await fetchIcs(feed.token)).status).toBe(404);
    await seedMembership(env, A, "amy", "member", "active");
    expect((await fetchIcs(feed.token)).status).toBe(200);

    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?").bind(A).run();
    localClear();
    expect((await fetchIcs(feed.token)).status).toBe(404);
  });

  it("does not let a user subscribe to a database they cannot see", async () => {
    const b = await buildDatabase("Secret plan", "a-secret");
    await expect(
      createFeed({ workspaceId: A, user: asUser("amy"), viewId: b.viewId, kind: "private" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("refuses views from other workspaces", async () => {
    const other = await buildDatabase("Beta events", "b-open", "bea", B);
    await expect(
      createFeed({ workspaceId: A, user: asUser("abe"), viewId: other.viewId, kind: "private" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("does not leak rows through a feed row that points at another workspace", async () => {
    const b = await buildDatabase("Events", "a-open");
    await addRow(b, "Only in A", day(2));
    const feed = await createFeed({
      workspaceId: A,
      user: asUser("abe"),
      viewId: b.viewId,
      kind: "private",
    });
    await env.DB.prepare("UPDATE calendar_feeds SET workspace_id = ? WHERE id = ?")
      .bind(B, feed.id)
      .run();
    await seedMembership(env, B, "abe", "member");
    localClear();
    const out = await fetchIcs(feed.token);
    expect(out.status).toBe(200);
    expect(out.text).not.toContain("BEGIN:VEVENT");
  });
});

describe("public feeds", () => {
  it("only lists rows on pages that are publicly visible", async () => {
    const b = await buildDatabase("Roadmap", "a-open");
    const shown = await addRow(b, "Published launch", day(2));
    await addRow(b, "Internal review", day(3));
    const shared = await addRow(b, "Shared publicly", day(4));
    await publishPage(shown.id, "abe", { slug: "launch" });
    await env.DB.prepare(
      "INSERT INTO page_shares (page_id, subject_type, subject_id, role, inherited, source_page_id, created_at, updated_at) VALUES (?, 'public', '*', 'view', 0, ?, ?, ?)",
    )
      .bind(shared.id, shared.id, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z")
      .run();
    localClear();
    const feed = await createFeed({
      workspaceId: A,
      user: asUser("abe"),
      viewId: b.viewId,
      kind: "public",
    });
    const out = await fetchIcs(feed.token);
    expect(out.status).toBe(200);
    expect(out.response.headers.get("cache-control")).toBe("public, max-age=900");
    expect(out.text).toContain("SUMMARY:Published launch");
    expect(out.text).toContain("URL:http://localhost/p/easel/launch");
    expect(out.text).toContain("SUMMARY:Shared publicly");
    expect(out.text).not.toContain("Internal review");
  });

  it("is empty when nothing is published and 404 when the workspace is suspended", async () => {
    const b = await buildDatabase("Roadmap", "a-open");
    await addRow(b, "Internal", day(2));
    const feed = await createFeed({
      workspaceId: A,
      user: asUser("abe"),
      viewId: b.viewId,
      kind: "public",
    });
    const out = await fetchIcs(feed.token);
    expect(out.status).toBe(200);
    expect(out.text).not.toContain("BEGIN:VEVENT");
    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?").bind(A).run();
    localClear();
    expect((await fetchIcs(feed.token)).status).toBe(404);
  });

  it("is only creatable by workspace admins and revocable by them", async () => {
    const b = await buildDatabase("Roadmap", "a-open");
    signIn("amy");
    const denied = await call(feedsPost, { body: { viewId: b.viewId, kind: "public" } });
    expect(denied.status).toBe(403);

    signIn("abe");
    const created = await call(feedsPost, { body: { viewId: b.viewId, kind: "public" } });
    expect(created.status).toBe(201);
    expect(created.body.url).toMatch(/\/api\/ics\/[A-Za-z0-9_-]{43}\.ics$/);

    signIn("amy");
    const feeds = await listFeeds({ workspaceId: A, userId: "amy", admin: false });
    expect(feeds).toHaveLength(0);
    const hidden = await call(feedDelete, { params: { feedId: created.body.id } });
    expect(hidden.status).toBe(404);

    signIn("abe");
    const removed = await call(feedDelete, { params: { feedId: created.body.id } });
    expect(removed.status).toBe(200);
    const token = created.body.url.split("/api/ics/")[1].replace(".ics", "");
    expect((await fetchIcs(token)).status).toBe(404);
  });
});

describe("feed cache", () => {
  it("serves repeat requests from the isolate cache and writes access time once", async () => {
    const b = await buildDatabase("Events", "a-open");
    await addRow(b, "Launch", day(2));
    const feed = await createFeed({
      workspaceId: A,
      user: asUser("amy"),
      viewId: b.viewId,
      kind: "private",
    });
    const first = await serveFeed(feed.token);
    await addRow(b, "Added later", day(3));
    const second = await serveFeed(feed.token);
    expect(second?.body).toBe(first?.body);
    expect(second?.body).not.toContain("Added later");
    await new Promise((r) => setTimeout(r, 10));
    const [row] = await rows<{ last_accessed_at: string | null }>(
      env,
      "SELECT last_accessed_at FROM calendar_feeds WHERE id = ?",
      [feed.id],
    );
    expect(row?.last_accessed_at).toBeTruthy();
    const stamp = row!.last_accessed_at;
    await serveFeed(feed.token);
    await new Promise((r) => setTimeout(r, 10));
    const [again] = await rows<{ last_accessed_at: string | null }>(
      env,
      "SELECT last_accessed_at FROM calendar_feeds WHERE id = ?",
      [feed.id],
    );
    expect(again?.last_accessed_at).toBe(stamp);
  });

  it("rejects malformed tokens without a lookup", async () => {
    signIn(null);
    const response = await icsRoute(new Request("http://localhost/api/ics/nope.ics"), {
      params: Promise.resolve({ token: "nope.ics" }),
    });
    expect(response.status).toBe(404);
  });
});

describe("calendar api", () => {
  it("aggregates several databases and orders by start", async () => {
    const one = await buildDatabase("Launches", "a-open");
    const two = await buildDatabase("Meetings", "a-open");
    await addRow(one, "Late", day(6));
    await addRow(two, "Early", `${day(1)}T14:00:00.000Z`, { hasTime: true });
    const res = await apiEvents(`${one.databaseId}:${one.dateId},${two.databaseId}:${two.dateId}`);
    expect(res.status).toBe(200);
    expect(res.body.events.map((e: { title: string }) => e.title)).toEqual(["Early", "Late"]);
    const [early] = res.body.events;
    expect(early.allDay).toBe(false);
    expect(early.databaseId).toBe(two.databaseId);
    expect(early.canEdit).toBe(true);
    expect(res.body.events[1].allDay).toBe(true);
  });

  it("only returns rows within the requested window", async () => {
    const b = await buildDatabase("Events", "a-open");
    await addRow(b, "Inside", day(2));
    await addRow(b, "Far away", day(200));
    const res = await apiEvents(`${b.databaseId}:${b.dateId}`);
    expect(res.body.events.map((e: { title: string }) => e.title)).toEqual(["Inside"]);
  });

  it("hides databases the viewer cannot see and other workspaces", async () => {
    const open = await buildDatabase("Open", "a-open");
    const secret = await buildDatabase("Secret", "a-secret");
    const beta = await buildDatabase("Beta", "b-open", "bea", B);
    await addRow(open, "Open row", day(2));
    await addRow(secret, "Secret row", day(2));
    await addRow(beta, "Beta row", day(2), {}, "bea");
    const sources = [open, secret, beta].map((s) => `${s.databaseId}:${s.dateId}`).join(",");

    const amy = await apiEvents(sources, "amy");
    expect(amy.body.events.map((e: { title: string }) => e.title)).toEqual(["Open row"]);
    const abe = await apiEvents(sources, "abe");
    expect(abe.body.events.map((e: { title: string }) => e.title).sort()).toEqual([
      "Open row",
      "Secret row",
    ]);
    const bea = await apiEvents(sources, "bea");
    expect(bea.body.events.map((e: { title: string }) => e.title)).toEqual(["Beta row"]);
  });

  it("ignores properties that are not dates", async () => {
    const b = await buildDatabase("Events", "a-open");
    await addRow(b, "Row", day(2));
    const text = await createProperty({
      databaseId: b.databaseId,
      name: "Note",
      type: "text",
      actorId: "abe",
    });
    const res = await apiEvents(`${b.databaseId}:${text.id}`);
    expect(res.body.events).toEqual([]);
  });

  it("caps the number of sources at 20", async () => {
    const built: Built[] = [];
    for (let i = 0; i < 22; i++) {
      const b = await buildDatabase(`Db ${String(i).padStart(2, "0")}`, "a-open");
      await addRow(b, `Row ${i}`, day(2));
      built.push(b);
    }
    const res = await apiEvents(built.map((b) => `${b.databaseId}:${b.dateId}`).join(","));
    expect(res.status).toBe(200);
    expect(res.body.capped).toBe(true);
    expect(res.body.events).toHaveLength(20);
    const titles = res.body.events.map((e: { title: string }) => e.title);
    expect(titles).not.toContain("Row 20");
    expect(titles).not.toContain("Row 21");
  });

  it("validates its query", async () => {
    signIn("amy");
    expect((await call(calendarRoute, { path: "/api/calendar?sources=x:y" })).status).toBe(400);
    const from = new Date().toISOString();
    const to = new Date(Date.now() + 400 * DAY).toISOString();
    expect(
      (
        await call(calendarRoute, {
          path: `/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&sources=a:b`,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(calendarRoute, {
          path: `/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(from)}&sources=a:b`,
        })
      ).status,
    ).toBe(400);
  });
});

describe("cleanup", () => {
  it("deletes feeds with the database", async () => {
    const b = await buildDatabase("Events", "a-open");
    await createFeed({ workspaceId: A, user: asUser("amy"), viewId: b.viewId, kind: "private" });
    expect(await rows(env, "SELECT id FROM calendar_feeds")).toHaveLength(1);
    await deletePagePermanently(b.databaseId);
    expect(await rows(env, "SELECT id FROM calendar_feeds")).toHaveLength(0);
  });

  it("deletes feeds when a workspace is purged", async () => {
    const b = await buildDatabase("Beta events", "b-open", "bea", B);
    await createFeed({ workspaceId: B, user: asUser("bea"), viewId: b.viewId, kind: "private" });
    await env.DB.prepare("UPDATE workspace SET status = 'deleted', purge_after = ? WHERE id = ?")
      .bind("2020-01-01T00:00:00.000Z", B)
      .run();
    localClear();
    let done = false;
    for (let i = 0; i < 20 && !done; i++) done = await purgeWorkspaceStep(B);
    expect(done).toBe(true);
    expect(
      await rows(env, "SELECT id FROM calendar_feeds WHERE workspace_id = ?", [B]),
    ).toHaveLength(0);
  });
});

describe("calendar model", () => {
  const event = (id: string, start: string, end: string, allDay = true) => ({
    id,
    databaseId: "d",
    propertyId: "p",
    title: id,
    icon: null,
    start,
    end,
    allDay,
    canEdit: true,
    lastModified: start,
    value: { start: allDay ? `${start}T00:00:00.000Z` : start, end: null, hasTime: !allDay },
  });

  it("starts weeks on the configured day", () => {
    expect(weekStart("2026-06-10", 1)).toBe("2026-06-08");
    expect(weekStart("2026-06-10", 0)).toBe("2026-06-07");
    expect(gridFor("month", "2026-06-15", 1)).toEqual({ start: "2026-06-01", count: 42 });
    expect(gridFor("week", "2026-06-15", 0)).toEqual({ start: "2026-06-14", count: 7 });
  });

  it("packs spanning events into lanes and clips them to the week", () => {
    const days = Array.from({ length: 7 }, (_, i) => `2026-06-${String(8 + i).padStart(2, "0")}`);
    const bars = layoutBars(days, [
      place(event("a", "2026-06-05", "2026-06-09")),
      place(event("b", "2026-06-09", "2026-06-09")),
      place(event("c", "2026-06-12", "2026-06-20")),
    ]);
    const a = bars.find((b) => b.event.id === "a")!;
    expect(a).toMatchObject({ colStart: 0, colSpan: 2, lane: 0, continuesBefore: true });
    expect(bars.find((b) => b.event.id === "b")!.lane).toBe(1);
    expect(bars.find((b) => b.event.id === "c")).toMatchObject({
      colStart: 4,
      colSpan: 3,
      continuesAfter: true,
    });
  });

  it("puts overlapping timed events side by side", () => {
    const at = (h: number, m = 0) => new Date(2026, 5, 10, h, m).toISOString();
    const blocks = layoutDay("2026-06-10", [
      event("x", at(9), at(10), false),
      event("y", at(9, 30), at(11), false),
      event("z", at(13), at(14), false),
    ]);
    const byId = Object.fromEntries(blocks.map((b) => [b.event.id, b]));
    expect(byId.x!.columns).toBe(2);
    expect(byId.y!.column).toBe(1);
    expect(byId.z!.columns).toBe(1);
    expect(byId.z!.top).toBe(13 * 48);
  });

  it("keeps duration and format when moving", () => {
    const moved = applyMove(event("a", "2026-06-10", "2026-06-11"), 2)!;
    expect(moved.moved.start).toBe("2026-06-12");
    expect(moved.moved.end).toBe("2026-06-13");
    expect((moved.value as { start: string }).start).toBe("2026-06-12T00:00:00.000Z");
    const timed = applyMove(
      event("t", "2026-06-10T09:00:00.000Z", "2026-06-10T10:00:00.000Z", false),
      0,
      30,
    )!;
    expect(timed.moved.start).toBe("2026-06-10T09:30:00.000Z");
    expect(timed.moved.end).toBe("2026-06-10T10:30:00.000Z");
  });
});

describe("checkedSources", () => {
  const databases = [{ id: "mail", optIn: true }, { id: "tasks" }, { id: "events" }];

  it("leaves Mail unticked to begin with, and in choices saved while it started ticked", () => {
    expect(checkedSources(databases, null, [])).toEqual(["tasks", "events"]);
    expect(checkedSources(databases, ["mail", "tasks"], [])).toEqual(["tasks"]);
  });

  it("keeps Mail once it is ticked", () => {
    expect(checkedSources(databases, ["tasks"], ["mail"])).toEqual(["tasks", "mail"]);
  });
});
