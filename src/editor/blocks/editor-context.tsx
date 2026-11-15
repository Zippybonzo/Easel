"use client";

import { createContext, useContext } from "react";
import type { Awareness } from "y-protocols/awareness";
import type { Doc } from "yjs";

export type EaselEditorContextValue = {
  pageId: string | null;
  teamspaceId: string | null;
  userId: string | null;
  /** The signed-in person's display name (an AI block records who last generated it). */
  userName?: string | null;
  /** The page's shared Y.Doc, for blocks that keep state beside the document (whiteboards). */
  doc?: Doc | null;
  awareness?: Awareness | null;
};

export const EaselEditorContext = createContext<EaselEditorContextValue>({
  pageId: null,
  teamspaceId: null,
  userId: null,
});

export const useEaselEditorContext = () => useContext(EaselEditorContext);

const fresh = new Set<string>();

export function markFreshBlock(id: string) {
  fresh.add(id);
}

export const isFreshBlock = (id: string): boolean => fresh.has(id);

export function clearFreshBlock(id: string) {
  fresh.delete(id);
}
