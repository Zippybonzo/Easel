export const TILE_SIZE = 256;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 18;
export const MAX_LATITUDE = 85.05112878;

export type LatLng = { lat: number; lng: number };
export type Point = { x: number; y: number };
export type Viewport = { center: LatLng; zoom: number; width: number; height: number };
export type Tile = { x: number; y: number; z: number; left: number; top: number };

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const clampZoom = (zoom: number) => clamp(Math.round(zoom), MIN_ZOOM, MAX_ZOOM);

export const clampLat = (lat: number) => clamp(lat, -MAX_LATITUDE, MAX_LATITUDE);

export const wrapLng = (lng: number) => {
  if (lng === 180) return 180;
  return ((((lng + 180) % 360) + 360) % 360) - 180;
};

export const worldSize = (zoom: number) => TILE_SIZE * 2 ** zoom;

export function project(lat: number, lng: number, zoom: number): Point {
  const size = worldSize(zoom);
  const sin = Math.sin((clampLat(lat) * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

export function unproject(x: number, y: number, zoom: number): LatLng {
  const size = worldSize(zoom);
  const n = Math.PI - (2 * Math.PI * y) / size;
  return {
    lat: clampLat((180 / Math.PI) * Math.atan(Math.sinh(n))),
    lng: wrapLng((x / size) * 360 - 180),
  };
}

export function viewportOrigin(viewport: Viewport): Point {
  const centre = project(viewport.center.lat, viewport.center.lng, viewport.zoom);
  return { x: centre.x - viewport.width / 2, y: centre.y - viewport.height / 2 };
}

export function toScreen(viewport: Viewport, lat: number, lng: number): Point {
  const origin = viewportOrigin(viewport);
  const p = project(lat, lng, viewport.zoom);
  const size = worldSize(viewport.zoom);
  let x = p.x - origin.x;
  const centreX = viewport.width / 2;
  if (x - centreX > size / 2) x -= size;
  else if (centreX - x > size / 2) x += size;
  return { x, y: p.y - origin.y };
}

export function fromScreen(viewport: Viewport, x: number, y: number): LatLng {
  const origin = viewportOrigin(viewport);
  return unproject(origin.x + x, origin.y + y, viewport.zoom);
}

export function visibleTiles(viewport: Viewport): Tile[] {
  const { zoom } = viewport;
  const origin = viewportOrigin(viewport);
  const count = 2 ** zoom;
  const first = Math.floor(origin.x / TILE_SIZE);
  const last = Math.floor((origin.x + viewport.width) / TILE_SIZE);
  const top = Math.max(0, Math.floor(origin.y / TILE_SIZE));
  const bottom = Math.min(count - 1, Math.floor((origin.y + viewport.height) / TILE_SIZE));
  const tiles: Tile[] = [];
  for (let ty = top; ty <= bottom; ty++)
    for (let tx = first; tx <= last; tx++)
      tiles.push({
        x: ((tx % count) + count) % count,
        y: ty,
        z: zoom,
        left: Math.round(tx * TILE_SIZE - origin.x),
        top: Math.round(ty * TILE_SIZE - origin.y),
      });
  return tiles;
}

export const tileUrl = (tile: Pick<Tile, "x" | "y" | "z">) =>
  `https://tile.openstreetmap.org/${tile.z}/${tile.x}/${tile.y}.png`;

export function panBy(viewport: Viewport, dx: number, dy: number): Viewport {
  const centre = project(viewport.center.lat, viewport.center.lng, viewport.zoom);
  const size = worldSize(viewport.zoom);
  const y = clamp(centre.y - dy, 0, size);
  return { ...viewport, center: unproject(centre.x - dx, y, viewport.zoom) };
}

export function zoomAt(viewport: Viewport, zoom: number, px: number, py: number): Viewport {
  const next = clampZoom(zoom);
  if (next === viewport.zoom) return viewport;
  const anchor = fromScreen(viewport, px, py);
  const anchored = project(anchor.lat, anchor.lng, next);
  const centre = unproject(
    anchored.x - px + viewport.width / 2,
    anchored.y - py + viewport.height / 2,
    next,
  );
  return { ...viewport, zoom: next, center: centre };
}

export type Bounds = { south: number; west: number; north: number; east: number };

export function boundsOf(points: LatLng[]): Bounds | null {
  if (!points.length) return null;
  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;
  for (const p of points) {
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
    west = Math.min(west, p.lng);
    east = Math.max(east, p.lng);
  }
  return { south, west, north, east };
}

export function fitBounds(
  points: LatLng[],
  width: number,
  height: number,
  options: { padding?: number; maxZoom?: number; minZoom?: number } = {},
): { center: LatLng; zoom: number } | null {
  const bounds = boundsOf(points);
  if (!bounds) return null;
  const padding = options.padding ?? 48;
  const maxZoom = options.maxZoom ?? 15;
  const minZoom = options.minZoom ?? MIN_ZOOM;
  const availableW = Math.max(1, width - padding * 2);
  const availableH = Math.max(1, height - padding * 2);
  let zoom = maxZoom;
  for (; zoom > minZoom; zoom--) {
    const sw = project(bounds.south, bounds.west, zoom);
    const ne = project(bounds.north, bounds.east, zoom);
    if (Math.abs(ne.x - sw.x) <= availableW && Math.abs(sw.y - ne.y) <= availableH) break;
  }
  const sw = project(bounds.south, bounds.west, zoom);
  const ne = project(bounds.north, bounds.east, zoom);
  return { center: unproject((sw.x + ne.x) / 2, (sw.y + ne.y) / 2, zoom), zoom };
}

export const isValidCoordinate = (lat: unknown, lng: unknown): boolean =>
  typeof lat === "number" &&
  typeof lng === "number" &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180 &&
  !(lat === 0 && lng === 0);
