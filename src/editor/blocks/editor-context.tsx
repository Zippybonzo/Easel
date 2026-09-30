"use client";

import { createContext, useContext } from "react";

export type EaselEditorContextValue = {
  pageId: string | null;
  teamspaceId: string | null;
  userId: string | null;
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
