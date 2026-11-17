"use client";

import { apiPost } from "@/lib/fetcher";
import { markLanded } from "./landed";

/** Moving a page, and taking the move back. Used by Move to and by sidebar drag and drop. */
export type MoveParent = {
  parentType: "teamspace" | "page" | "database" | "workspace_private";
  parentId: string | null;
};
export type MoveOrigin = MoveParent & { index: number };
export type MoveResult = { from: MoveOrigin; to: MoveParent & { title: string } };
export type MadeMove = { id: string; from: MoveOrigin; to: MoveParent };

export const sameParent = (a: MoveParent, b: MoveParent) =>
  a.parentType === b.parentType && (a.parentId ?? null) === (b.parentId ?? null);

export const requestMove = (pageId: string, target: MoveParent & { index?: number }) =>
  apiPost<MoveResult>(`/api/pages/${pageId}/move`, target);

/**
 * Takes moves back, the newest first: each one's index counted the siblings as they were just
 * before it, so undoing in reverse puts every page exactly where it was.
 */
export async function undoMoves(moves: readonly MadeMove[]) {
  for (const move of [...moves].reverse()) await requestMove(move.id, move.from);
}

/** The parents whose child lists change when these moves happen (or are undone). */
export const touchedParents = (moves: readonly MadeMove[]) => [
  ...new Set(moves.flatMap((m) => [m.from.parentId, m.to.parentId]).filter(Boolean) as string[]),
];

// The page on screen and its breadcrumb trail, so a move of any of them can re-render the page
// (its breadcrumbs would otherwise still show the old place).
let trail: string[] = [];
export const setOnScreenTrail = (ids: string[]) => {
  trail = ids;
};
export function isOnScreen(ids: readonly string[]): boolean {
  if (typeof location === "undefined") return false;
  const here = location.pathname.split("/")[1] ?? "";
  return ids.some((id) => id === here || trail.includes(id));
}

/**
 * Tells the sidebar to look again (the tree, and the open child lists of every parent involved)
 * and re-renders the page on screen when it, or one of its ancestors, moved.
 */
export function announceMoves(moves: readonly MadeMove[], refreshPage: () => void) {
  if (!moves.length) return;
  for (const move of moves) markLanded(move.id, "moved");
  window.dispatchEvent(
    new CustomEvent("easel:sidebar-remote", {
      detail: { ids: moves.map((m) => m.id), parents: touchedParents(moves) },
    }),
  );
  if (isOnScreen(moves.map((m) => m.id))) refreshPage();
}
