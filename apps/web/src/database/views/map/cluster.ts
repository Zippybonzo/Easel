import { project } from "./mercator";

export type MapPoint = { id: string; lat: number; lng: number; color?: string | null };

export type Cluster = {
  key: string;
  lat: number;
  lng: number;
  count: number;
  points: MapPoint[];
};

export function clusterPoints(points: MapPoint[], zoom: number, cellSize = 44): Cluster[] {
  const cells = new Map<string, MapPoint[]>();
  for (const point of points) {
    const p = project(point.lat, point.lng, zoom);
    const key = `${Math.floor(p.x / cellSize)}:${Math.floor(p.y / cellSize)}`;
    const bucket = cells.get(key);
    if (bucket) bucket.push(point);
    else cells.set(key, [point]);
  }
  const cellClusters: Cluster[] = [];
  for (const [key, bucket] of cells) {
    const lat = bucket.reduce((sum, p) => sum + p.lat, 0) / bucket.length;
    const lng = bucket.reduce((sum, p) => sum + p.lng, 0) / bucket.length;
    cellClusters.push({
      key: bucket.length === 1 ? bucket[0]!.id : `c:${key}`,
      lat,
      lng,
      count: bucket.length,
      points: bucket,
    });
  }
  return mergeCrowded(cellClusters, zoom, cellSize * 0.8);
}

/**
 * Grid cells split points that sit either side of a cell edge, so two markers can land on top
 * of each other and hide each other's counts. Any closer than `gap` pixels join the larger.
 */
function mergeCrowded(clusters: Cluster[], zoom: number, gap: number): Cluster[] {
  const ordered = [...clusters].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  const merged: (Cluster & { x: number; y: number })[] = [];
  for (const cluster of ordered) {
    const at = project(cluster.lat, cluster.lng, zoom);
    const host = merged.find((m) => Math.hypot(m.x - at.x, m.y - at.y) < gap);
    if (!host) {
      merged.push({ ...cluster, ...at });
      continue;
    }
    const count = host.count + cluster.count;
    host.lat = (host.lat * host.count + cluster.lat * cluster.count) / count;
    host.lng = (host.lng * host.count + cluster.lng * cluster.count) / count;
    host.points = [...host.points, ...cluster.points];
    host.count = count;
    if (!host.key.startsWith("c:")) host.key = `c:${host.key}`;
    const moved = project(host.lat, host.lng, zoom);
    host.x = moved.x;
    host.y = moved.y;
  }
  return merged.map(({ x: _x, y: _y, ...cluster }) => cluster);
}

export const PIN_COLORS: Record<string, string> = {
  default: "#8b8a86",
  gray: "#787774",
  brown: "#976d57",
  orange: "#cc7d24",
  yellow: "#c29343",
  green: "#548164",
  blue: "#487ca5",
  purple: "#8a67ab",
  pink: "#b35488",
  red: "#c4554d",
};

export const pinColor = (color: string | null | undefined) =>
  PIN_COLORS[color ?? ""] ?? "var(--accent)";
