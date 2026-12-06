"use client";

import { useSyncExternalStore } from "react";

/**
 * The last places pages were moved to with Move to, newest first, so the usual destination is
 * one Enter away. They live in this browser, per workspace, like sidebar shortcuts.
 */
export type MoveDestination =
  | { kind: "teamspace"; id: string; title: string; icon: unknown }
  | { kind: "private"; id: null; title: string; icon: null }
  | { kind: "page"; id: string; title: string; icon: unknown; path: string };

export const MAX_MOVE_RECENTS = 3;
const EVENT = "easel:move-recents";
const keyFor = (workspaceId: string) => `easel:move-recents:${workspaceId}`;
const EMPTY: MoveDestination[] = [];
const cache = new Map<string, { raw: string | null; list: MoveDestination[] }>();

export const destinationKey = (d: Pick<MoveDestination, "kind" | "id">) =>
  `${d.kind}:${d.id ?? "private"}`;

const isDestination = (d: any): d is MoveDestination =>
  !!d &&
  typeof d.title === "string" &&
  ((d.kind === "private" && d.id === null) ||
    ((d.kind === "teamspace" || d.kind === "page") && typeof d.id === "string" && !!d.id));

export function parseMoveRecents(raw: string | null): MoveDestination[] {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return EMPTY;
    const list = parsed
      .filter(isDestination)
      .map((d) =>
        d.kind === "page" ? { ...d, path: typeof d.path === "string" ? d.path : "" } : d,
      );
    return list.length ? list.slice(0, MAX_MOVE_RECENTS) : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** `destination` to the front, without a repeat, keeping the newest three. */
export function withDestination(
  list: readonly MoveDestination[],
  destination: MoveDestination,
): MoveDestination[] {
  const key = destinationKey(destination);
  return [destination, ...list.filter((d) => destinationKey(d) !== key)].slice(0, MAX_MOVE_RECENTS);
}

export function withoutDestination(
  list: readonly MoveDestination[],
  destination: Pick<MoveDestination, "kind" | "id">,
): MoveDestination[] {
  const key = destinationKey(destination);
  return list.filter((d) => destinationKey(d) !== key);
}

/**
 * The remembered destinations worth offering for these pages: not where the page already is,
 * and not one of the pages being moved.
 */
export function offeredDestinations(
  list: readonly MoveDestination[],
  current: { parentType: string; parentId: string | null } | null,
  movingIds: readonly string[],
): MoveDestination[] {
  return list.filter((d) => {
    if (d.kind === "page" && movingIds.includes(d.id)) return false;
    if (!current) return true;
    if (d.kind === "private") return current.parentType !== "workspace_private";
    if (d.kind === "teamspace")
      return !(current.parentType === "teamspace" && current.parentId === d.id);
    return !(current.parentType === "page" && current.parentId === d.id);
  });
}

function read(workspaceId: string): MoveDestination[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(keyFor(workspaceId));
  } catch {
    return EMPTY;
  }
  const hit = cache.get(workspaceId);
  if (hit && hit.raw === raw) return hit.list;
  const list = parseMoveRecents(raw);
  cache.set(workspaceId, { raw, list });
  return list;
}

function write(workspaceId: string, list: MoveDestination[]) {
  try {
    localStorage.setItem(keyFor(workspaceId), JSON.stringify(list));
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

const subscribe = (onChange: () => void) => {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

export function useMoveRecents(workspaceId: string): MoveDestination[] {
  return useSyncExternalStore(
    subscribe,
    () => read(workspaceId),
    () => EMPTY,
  );
}

export function rememberDestination(workspaceId: string, destination: MoveDestination) {
  write(workspaceId, withDestination(read(workspaceId), destination));
}

export function forgetDestination(
  workspaceId: string,
  destination: Pick<MoveDestination, "kind" | "id">,
) {
  const list = read(workspaceId);
  const next = withoutDestination(list, destination);
  if (next.length !== list.length) write(workspaceId, next);
}
