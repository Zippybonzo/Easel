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
  const clusters: Cluster[] = [];
  for (const [key, bucket] of cells) {
    const lat = bucket.reduce((sum, p) => sum + p.lat, 0) / bucket.length;
    const lng = bucket.reduce((sum, p) => sum + p.lng, 0) / bucket.length;
    clusters.push({
      key: bucket.length === 1 ? bucket[0]!.id : `c:${key}`,
      lat,
      lng,
      count: bucket.length,
      points: bucket,
    });
  }
  return clusters;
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
