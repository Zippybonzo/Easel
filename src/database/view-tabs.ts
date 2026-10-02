import type { ViewDTO } from "./types";

export const orderViews = <T extends Pick<ViewDTO, "id" | "sortIndex">>(views: T[]): T[] =>
  [...views].sort((a, b) => a.sortIndex - b.sortIndex || (a.id < b.id ? -1 : 1));

const STEP = 1024;

export function sortIndexBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return STEP;
  if (before === undefined) return after! - STEP;
  if (after === undefined) return before + STEP;
  return before + (after - before) / 2;
}

export function moveView<T extends Pick<ViewDTO, "id" | "sortIndex">>(
  views: T[],
  activeId: string,
  overId: string,
): { order: T[]; sortIndex: number } | null {
  const ordered = orderViews(views);
  const from = ordered.findIndex((v) => v.id === activeId);
  const to = ordered.findIndex((v) => v.id === overId);
  if (from < 0 || to < 0 || from === to) return null;
  const order = [...ordered];
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved!);
  const sortIndex = sortIndexBetween(order[to - 1]?.sortIndex, order[to + 1]?.sortIndex);
  order[to] = { ...moved!, sortIndex };
  return { order, sortIndex };
}

/**
 * Which tabs fit in the row, in their own order. When some do not fit, room is kept for the
 * "N more" button, and the active tab is always shown, taking the place of the last one that
 * would otherwise have fitted.
 */
export function fitTabs(
  widths: number[],
  available: number,
  {
    gap = 0,
    moreWidth = 0,
    activeIndex = -1,
  }: { gap?: number; moreWidth?: number; activeIndex?: number } = {},
): { visible: number[]; hidden: number[] } {
  const all = widths.map((_, i) => i);
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);
  if (total <= available) return { visible: all, hidden: [] };
  const room = available - moreWidth - gap;
  const visible: number[] = [];
  let used = 0;
  for (const i of all) {
    const next = used + (visible.length ? gap : 0) + widths[i]!;
    if (next > room) break;
    visible.push(i);
    used = next;
  }
  if (activeIndex >= 0 && !visible.includes(activeIndex)) {
    const width = (list: number[]) =>
      list.reduce((sum, i) => sum + widths[i]!, 0) + gap * Math.max(0, list.length - 1);
    while (visible.length && width([...visible, activeIndex]) > room) visible.pop();
    visible.push(activeIndex);
    visible.sort((a, b) => a - b);
  }
  if (!visible.length && widths.length) visible.push(activeIndex >= 0 ? activeIndex : 0);
  const shown = new Set(visible);
  return { visible, hidden: all.filter((i) => !shown.has(i)) };
}

export function viewLinkPath(
  view: Pick<ViewDTO, "id" | "ownerBlockId">,
  containerId: string,
  ownerPageId?: string | null,
): string {
  if (view.ownerBlockId && ownerPageId) return `/${ownerPageId}#block-${view.ownerBlockId}`;
  return `/${containerId}/v/${view.id}`;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const MAX_MATCHES = 200;

/** Where the query occurs in the text, case-insensitively, as the server's LIKE matches it. */
export function searchRanges(text: string, query: string): [number, number][] {
  const needle = query.trim();
  if (!needle || !text) return [];
  const pattern = new RegExp(escapeRegExp(needle), "giu");
  const out: [number, number][] = [];
  for (const match of text.matchAll(pattern)) {
    out.push([match.index!, match.index! + match[0].length]);
    if (out.length >= MAX_MATCHES) break;
  }
  return out;
}

export function viewLinkFromUrl(
  raw: string,
  origin: string,
): { databaseId: string; viewId: string | null } | null {
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
  const parts = url.pathname.split("/").filter(Boolean);
  const [id, marker, viewId] = parts[0] === "w" ? parts.slice(2) : parts;
  if (!id || !ULID.test(id)) return null;
  if (marker === "v" && viewId && ULID.test(viewId)) return { databaseId: id, viewId };
  if (marker) return null;
  const queryView = url.searchParams.get("v");
  return { databaseId: id, viewId: queryView && ULID.test(queryView) ? queryView : null };
}
