import { useSyncExternalStore } from "react";

/**
 * Pages open in this tab that can take an agent's answer ("Add to page"). The editor's AI layer
 * registers its page while the person can edit it, and the agent panel, which lives outside the
 * editor, asks here whether an answer can go in and puts it there. Nothing is sent anywhere: the
 * answer becomes ordinary blocks in the live document, written by the person who asked for it.
 */

export type InsertResult = {
  /** How many blocks went in. */
  count: number;
  /** Takes them back out (the toast's Undo); false when they were already edited away. */
  undo: () => boolean;
};

type Inserter = (markdown: string) => InsertResult | null;

const inserters = new Map<string, Inserter>();
const listeners = new Set<() => void>();
let version = 0;

const announce = () => {
  version++;
  for (const listener of listeners) listener();
};

export function registerPageInserter(pageId: string, inserter: Inserter): () => void {
  inserters.set(pageId, inserter);
  announce();
  return () => {
    if (inserters.get(pageId) !== inserter) return;
    inserters.delete(pageId);
    announce();
  };
}

export function insertIntoPage(pageId: string, markdown: string): InsertResult | null {
  const inserter = inserters.get(pageId);
  if (!inserter || !markdown.trim()) return null;
  return inserter(markdown);
}

/** Whether an answer could be added to this page right now. */
export function useCanInsertInto(pageId: string | null | undefined): boolean {
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => version,
    () => 0,
  );
  return !!pageId && inserters.has(pageId);
}
