import { describe, expect, it, vi } from "vitest";
import { blockText, extractPreview, relativeTime } from "../../src/database/views/feed/preview";
import { clusterPoints, pinColor } from "../../src/database/views/map/cluster";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  type Viewport,
  boundsOf,
  fitBounds,
  fromScreen,
  isValidCoordinate,
  panBy,
  project,
  toScreen,
  unproject,
  visibleTiles,
  wrapLng,
  zoomAt,
} from "../../src/database/views/map/mercator";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const block = (type: string, value: string, children: unknown[] = []) => ({
  type,
  content: [text(value)],
  children,
});

describe("mercator", () => {
  it("projects and unprojects round trip", () => {
    for (const [lat, lng] of [
      [51.5074, -0.1278],
      [-33.8688, 151.2093],
      [0.0001, 179.9],
      [84, -120],
    ] as const) {
      for (const zoom of [1, 6, 14]) {
        const p = project(lat, lng, zoom);
        const back = unproject(p.x, p.y, zoom);
        expect(back.lat).toBeCloseTo(lat, 5);
        expect(back.lng).toBeCloseTo(lng, 5);
      }
    }
  });

  it("puts the equator and prime meridian at the world centre", () => {
    const p = project(0, 0, 2);
    expect(p.x).toBeCloseTo(512);
    expect(p.y).toBeCloseTo(512);
  });

  it("clamps latitudes beyond web mercator limits", () => {
    const p = project(90, 0, 3);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(p.y).toBeCloseTo(0, 3);
  });

  it("wraps longitudes", () => {
    expect(wrapLng(190)).toBeCloseTo(-170);
    expect(wrapLng(-190)).toBeCloseTo(170);
    expect(wrapLng(45)).toBe(45);
  });

  const viewport: Viewport = {
    center: { lat: 48.85, lng: 2.35 },
    zoom: 10,
    width: 800,
    height: 600,
  };

  it("centres the viewport centre on the screen middle", () => {
    const at = toScreen(viewport, 48.85, 2.35);
    expect(at.x).toBeCloseTo(400);
    expect(at.y).toBeCloseTo(300);
    const back = fromScreen(viewport, 400, 300);
    expect(back.lat).toBeCloseTo(48.85, 5);
    expect(back.lng).toBeCloseTo(2.35, 5);
  });

  it("pans by the drag delta", () => {
    const moved = panBy(viewport, 100, 50);
    const at = toScreen(moved, viewport.center.lat, viewport.center.lng);
    expect(at.x).toBeCloseTo(500, 3);
    expect(at.y).toBeCloseTo(350, 3);
  });

  it("keeps the point under the cursor fixed when zooming", () => {
    const before = fromScreen(viewport, 120, 80);
    const zoomed = zoomAt(viewport, 12, 120, 80);
    expect(zoomed.zoom).toBe(12);
    const after = fromScreen(zoomed, 120, 80);
    expect(after.lat).toBeCloseTo(before.lat, 4);
    expect(after.lng).toBeCloseTo(before.lng, 4);
  });

  it("clamps zoom", () => {
    expect(zoomAt(viewport, 99, 0, 0).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(viewport, -4, 0, 0).zoom).toBe(MIN_ZOOM);
  });

  it("lists visible tiles that cover the viewport with wrapped x", () => {
    const tiles = visibleTiles({ center: { lat: 0, lng: 179 }, zoom: 3, width: 900, height: 500 });
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) {
      expect(tile.x).toBeGreaterThanOrEqual(0);
      expect(tile.x).toBeLessThan(8);
      expect(tile.y).toBeGreaterThanOrEqual(0);
      expect(tile.y).toBeLessThan(8);
    }
    expect(Math.min(...tiles.map((t) => t.left))).toBeLessThanOrEqual(0);
    expect(Math.max(...tiles.map((t) => t.left + 256))).toBeGreaterThanOrEqual(900);
  });

  it("fits bounds so every point is on screen", () => {
    const points = [
      { lat: 51.5, lng: -0.12 },
      { lat: 40.71, lng: -74.0 },
      { lat: 35.68, lng: 139.69 },
    ];
    const fit = fitBounds(points, 900, 600, { padding: 40 })!;
    const vp: Viewport = { center: fit.center, zoom: fit.zoom, width: 900, height: 600 };
    for (const p of points) {
      const at = toScreen(vp, p.lat, p.lng);
      expect(at.y).toBeGreaterThanOrEqual(0);
      expect(at.y).toBeLessThanOrEqual(600);
    }
    const bounds = boundsOf(points)!;
    expect(bounds.west).toBe(-74.0);
    expect(bounds.north).toBe(51.5);
  });

  it("fits a single point at the max zoom and none as null", () => {
    expect(fitBounds([], 800, 600)).toBeNull();
    const fit = fitBounds([{ lat: 10, lng: 20 }], 800, 600, { maxZoom: 14 })!;
    expect(fit.zoom).toBe(14);
    expect(fit.center.lat).toBeCloseTo(10, 4);
    expect(fit.center.lng).toBeCloseTo(20, 4);
  });

  it("validates coordinates", () => {
    expect(isValidCoordinate(51, 0)).toBe(true);
    expect(isValidCoordinate(0, 0)).toBe(false);
    expect(isValidCoordinate(91, 0)).toBe(false);
    expect(isValidCoordinate("1", 2)).toBe(false);
    expect(isValidCoordinate(Number.NaN, 2)).toBe(false);
  });
});

describe("clustering", () => {
  const near = [
    { id: "a", lat: 51.5, lng: -0.1 },
    { id: "b", lat: 51.5001, lng: -0.1001 },
    { id: "c", lat: 51.5002, lng: -0.1002 },
  ];
  const far = { id: "d", lat: -33.9, lng: 151.2 };

  it("groups overlapping points at low zoom and separates them when zoomed in", () => {
    const low = clusterPoints([...near, far], 4);
    expect(low.map((c) => c.count).sort()).toEqual([1, 3]);
    const high = clusterPoints([...near, far], 18);
    expect(high.every((c) => c.count === 1)).toBe(true);
    expect(high).toHaveLength(4);
  });

  it("joins markers that would overlap across a grid cell edge", () => {
    // About a pixel apart at zoom 4, either side of the cell edge at x = 47 * 44.
    const edge = [
      { id: "p", lat: 0, lng: 1.7 },
      { id: "q", lat: 0, lng: 1.8 },
    ];
    const clusters = clusterPoints(edge, 4, 44);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.count).toBe(2);
    expect(clusters[0]!.key.startsWith("c:")).toBe(true);
    // Far apart they stay separate.
    expect(clusterPoints([edge[0]!, far], 4)).toHaveLength(2);
  });

  it("gives clusters a centroid and stable keys", () => {
    const cluster = clusterPoints(near, 3).find((c) => c.count === 3)!;
    expect(cluster.lat).toBeCloseTo(51.5001, 4);
    expect(cluster.points.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(clusterPoints(near, 3)[0]!.key).toBe(clusterPoints(near, 3)[0]!.key);
    expect(clusterPoints([far], 3)[0]!.key).toBe("d");
  });

  it("keeps identical coordinates together at any zoom", () => {
    const same = [
      { id: "x", lat: 10, lng: 10 },
      { id: "y", lat: 10, lng: 10 },
    ];
    expect(clusterPoints(same, MAX_ZOOM)).toHaveLength(1);
  });

  it("maps select colours to pin colours", () => {
    expect(pinColor("red")).toMatch(/^#/);
    expect(pinColor(null)).toBe("var(--accent)");
  });
});

describe("feed preview", () => {
  it("extracts the first three non-empty blocks", () => {
    const doc = [
      block("heading", "Title"),
      { type: "paragraph", content: [], children: [] },
      block("paragraph", "One"),
      block("bulletListItem", "Two"),
      block("paragraph", "Four"),
    ];
    expect(extractPreview(doc)).toEqual(["Title", "One", "Two"]);
  });

  it("returns more blocks when full content is requested", () => {
    const doc = Array.from({ length: 10 }, (_, i) => block("paragraph", `Line ${i}`));
    expect(extractPreview(doc, { full: true })).toHaveLength(10);
    expect(extractPreview(doc)).toHaveLength(3);
  });

  it("reads nested children, links and tables and skips media", () => {
    const doc = [
      { type: "image", props: { url: "x" }, content: undefined, children: [] },
      {
        type: "paragraph",
        content: [text("See "), { type: "link", href: "x", content: [text("this link")] }],
        children: [block("paragraph", "Nested")],
      },
      {
        type: "table",
        content: {
          type: "tableContent",
          rows: [{ cells: [[text("A")], [text("B")]] }, { cells: [[text("C")], [text("D")]] }],
        },
        children: [],
      },
    ];
    expect(extractPreview(doc, { full: true })).toEqual([
      "See this link",
      "Nested",
      "A · B / C · D",
    ]);
    expect(blockText({ type: "divider" })).toBe("");
  });

  it("truncates long blocks and tolerates bad input", () => {
    const long = extractPreview([block("paragraph", "x".repeat(1000))]);
    expect(long[0]!.length).toBeLessThanOrEqual(321);
    expect(long[0]!.endsWith("…")).toBe(true);
    expect(extractPreview(null)).toEqual([]);
    expect(extractPreview("nope")).toEqual([]);
    expect(extractPreview([null, 4, {}])).toEqual([]);
  });

  it("formats relative time", () => {
    const now = Date.parse("2026-03-15T12:00:00.000Z");
    expect(relativeTime("2026-03-15T11:59:40.000Z", now)).toBe("Just now");
    expect(relativeTime("2026-03-15T11:15:00.000Z", now)).toBe("45m ago");
    expect(relativeTime("2026-03-15T07:00:00.000Z", now)).toBe("5h ago");
    expect(relativeTime("2026-03-12T12:00:00.000Z", now)).toBe("3d ago");
    expect(relativeTime("2026-01-02T12:00:00.000Z", now)).toBe("2 Jan");
    expect(relativeTime("2024-01-02T12:00:00.000Z", now)).toBe("2 Jan 2024");
    expect(relativeTime(null, now)).toBe("");
    expect(relativeTime("garbage", now)).toBe("");
  });
});

const { createDatabase } = await import("@/server/db/queries/properties");
const { createRow } = await import("@/server/db/queries/row-writes");
const { createView } = await import("@/server/db/queries/views");
const { POST: previews } = await import("@app/api/databases/[databaseId]/previews/route");

describe("previews endpoint", () => {
  let env: TestEnv;

  const setup = async () => {
    env = installTestEnv();
    await seedUser(env, "alice");
    await seedUser(env, "bob");
    await seedTeamspace(env, "ts-open");
    const mk = async (title: string) =>
      (
        await createDatabase({
          parentType: "teamspace",
          parentId: "ts-open",
          title,
          actorId: "alice",
        })
      ).databaseId;
    const dbA = await mk("A");
    const dbB = await mk("B");
    const rowA = (await createRow({ databaseId: dbA, actorId: "alice", title: "Row A" })).id;
    const rowB = (await createRow({ databaseId: dbB, actorId: "alice", title: "Row B" })).id;
    const put = (pageId: string, snapshot: unknown[]) =>
      env.DB.prepare(
        "INSERT OR REPLACE INTO page_documents (page_id, snapshot_json, plain_text, snapshot_version, updated_at) VALUES (?, ?, '', '1', ?)",
      )
        .bind(pageId, JSON.stringify(snapshot), "2026-01-01T00:00:00.000Z")
        .run();
    await put(rowA, [block("paragraph", "Hello"), block("paragraph", "World")]);
    await put(rowB, [block("paragraph", "Secret")]);
    signIn("bob");
    return { dbA, dbB, rowA, rowB };
  };

  it("returns previews in one call and scopes ids to the database", async () => {
    const { dbA, rowA, rowB } = await setup();
    const { status, body } = await call(previews, {
      params: { databaseId: dbA },
      body: { pageIds: [rowA, rowB, "missing"] },
    });
    expect(status).toBe(200);
    expect(body.previews[rowA]).toEqual(["Hello", "World"]);
    expect(body.previews[rowB]).toEqual([]);
    expect(body.previews.missing).toEqual([]);
  });

  it("honours the full flag and rejects oversized batches", async () => {
    const { dbA, rowA } = await setup();
    const full = await call(previews, {
      params: { databaseId: dbA },
      body: { pageIds: [rowA], full: true },
    });
    expect(full.body.previews[rowA]).toEqual(["Hello", "World"]);
    const many = await call(previews, {
      params: { databaseId: dbA },
      body: { pageIds: Array.from({ length: 61 }, (_, i) => `p${i}`) },
    });
    expect(many.status).toBe(400);
  });

  it("hides previews from users without access to the database", async () => {
    const { rowA } = await setup();
    const priv = (
      await createDatabase({
        parentType: "workspace_private",
        workspaceId: "ws-default",
        parentId: null,
        title: "Private",
        actorId: "alice",
      })
    ).databaseId;
    const { status } = await call(previews, {
      params: { databaseId: priv },
      body: { pageIds: [rowA] },
    });
    expect(status).toBe(404);
  });
});

describe("map and feed views", () => {
  it("creates map and feed views with defaults", async () => {
    const env = installTestEnv();
    await seedUser(env, "alice");
    await seedTeamspace(env, "ts-open");
    const { databaseId } = await createDatabase({
      parentType: "teamspace",
      parentId: "ts-open",
      title: "Places",
      actorId: "alice",
    });
    const map = await createView({ databaseId, layout: "map", actorId: "alice" });
    expect(map.layout).toBe("map");
    expect(map.name).toBe("Map");
    const feed = await createView({ databaseId, layout: "feed", actorId: "alice" });
    expect(feed.layout).toBe("feed");
    expect(feed.options.feedTime).toBe("created");
    expect(feed.options.showPageContent).toBe(false);
  });
});
