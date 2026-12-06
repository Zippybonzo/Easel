"use client";

import { yDocToBlocks } from "@/server/durable-objects/yjs-blocks";
import { type BlockLike, diffBlocks } from "@/suggestions/block-diff";
import { saveBlockDrafts } from "@/suggestions/client";
import type { BlockDraft, SuggestionDTO } from "@/suggestions/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";

/**
 * A suggesting session (docs/suggestions.md): your own copy of the page, forked from the live
 * document. Everyone else's edits keep flowing into it (Yjs merges them with yours), nothing you
 * type flows back. What differs between the two, block by block, is your set of suggestions,
 * saved a moment after you stop typing. When someone accepts or rejects one of them the copy is
 * forked afresh (with your remaining suggestions put back), so a change can't arrive twice.
 */

export const LIVE_ORIGIN = "easel-live";

/** Short enough that people watching see a suggestion take shape as it is typed. */
const SAVE_DELAY_MS = 400;

export type SuggestSession = {
  /** The copy the editor is bound to while suggesting. */
  doc: Y.Doc;
  /**
   * The copy's own presence. The live page's would draw your own caret back at you (the copy
   * is a different Yjs client), as a stranger's cursor in the middle of your typing.
   */
  provider: { awareness: Awareness };
  /** Changes whenever the copy is forked again; the editor is rebuilt for it. */
  version: number;
  /** Your open block suggestions to put back into a fresh copy, once its editor is up. */
  seed: BlockDraft[] | null;
  seeded: () => void;
  /** What your copy changes right now, for drawing it as you type. */
  drafts: () => BlockDraft[];
  live: Y.Doc;
  saving: boolean;
  /** Saves now (leaving the mode, closing the page). */
  flush: () => Promise<void>;
};

const blocksOf = (doc: Y.Doc) => yDocToBlocks(doc) as unknown as BlockLike[];

export const draftsOf = (live: Y.Doc, mine: Y.Doc): BlockDraft[] =>
  diffBlocks(blocksOf(live), blocksOf(mine));

/** A suggestion as the draft the editor would have produced. */
export const toDraft = (s: SuggestionDTO): BlockDraft => ({
  key: s.targetId ?? (Array.isArray(s.after) ? ((s.after[0] as any)?.id ?? s.id) : s.id),
  op: s.op as BlockDraft["op"],
  targetId: s.targetId,
  anchorId: s.anchorId,
  placement: s.placement,
  before: s.before,
  after: s.after,
});

export function useSuggestSession(
  pageId: string,
  live: Y.Doc | null,
  active: boolean,
  mine: SuggestionDTO[] | null,
  /** Ids of your suggestions here settled lately (the payload's `recentlyResolved`). */
  resolved: string[] | null,
  onError: (message: string) => void,
): SuggestSession | null {
  const [fork, setFork] = useState<{
    doc: Y.Doc;
    awareness: Awareness;
    version: number;
    detach: () => void;
  } | null>(null);
  const [seed, setSeed] = useState<BlockDraft[] | null>(null);
  const [saving, setSaving] = useState(false);
  const lastSent = useRef<string>("");
  /** Settled ids already reflected in the current copy. */
  const known = useRef(new Set<string>());
  const resolvedRef = useRef(resolved);
  resolvedRef.current = resolved;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Promise<void> | null>(null);
  const forkRef = useRef(fork);
  forkRef.current = fork;
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const errorRef = useRef(onError);
  errorRef.current = onError;

  const save = useCallback(async () => {
    timer.current = null;
    const current = forkRef.current;
    if (!current || !live) return;
    const drafts = draftsOf(live, current.doc);
    const json = JSON.stringify(drafts);
    if (json === lastSent.current) return;
    lastSent.current = json;
    setSaving(true);
    const job = saveBlockDrafts(pageId, drafts)
      .catch((e) => {
        lastSent.current = "";
        errorRef.current((e as Error).message || "Your suggestions couldn’t be saved");
      })
      .finally(() => setSaving(false));
    pending.current = job;
    await job;
  }, [live, pageId]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
  }, [save]);

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      await save();
    }
    await pending.current;
  }, [save]);

  /**
   * A fresh copy of the live page. Live updates are forwarded from the moment it is made: one
   * that arrived before a later effect subscribed would never reach the copy, and the copy
   * would quietly drift from the page.
   */
  const startFork = useCallback(
    (from: Y.Doc, drafts: BlockDraft[]) => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      const doc = new Y.Doc();
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(from), LIVE_ORIGIN);
      const forward = (update: Uint8Array) => {
        Y.applyUpdate(doc, update, LIVE_ORIGIN);
        // Someone else's change landing mid-pause waits for the copy to settle before saving.
        if (timer.current) schedule();
      };
      from.on("update", forward);
      lastSent.current = JSON.stringify(drafts);
      known.current = new Set(resolvedRef.current ?? []);
      setSeed(drafts.length ? drafts : null);
      const awareness = new Awareness(doc);
      setFork((prev) => ({
        doc,
        awareness,
        version: (prev?.version ?? 0) + 1,
        detach: () => {
          from.off("update", forward);
          awareness.destroy();
        },
      }));
    },
    [schedule],
  );

  // Fork when the mode turns on (once the open suggestions are known), drop it when it turns off.
  const ready = mine !== null;
  useEffect(() => {
    if (!active || !live || !ready) {
      setFork(null);
      return;
    }
    startFork(live, (mineRef.current ?? []).map(toDraft));
  }, [active, live, ready, startFork]);

  // Edits to the copy are saved as suggestions; a copy that's replaced is let go.
  useEffect(() => {
    if (!fork) return;
    const onMine = (_update: Uint8Array, origin: unknown) => {
      if (origin !== LIVE_ORIGIN) schedule();
    };
    fork.doc.on("update", onMine);
    return () => {
      fork.detach();
      fork.doc.off("update", onMine);
      fork.doc.destroy();
    };
  }, [fork, schedule]);

  // One of yours was accepted, rejected or withdrawn: its change is (or isn't) on the page now,
  // so your copy is forked afresh with the rest, before the merge could show it twice.
  useEffect(() => {
    if (!active || !mine || !resolved || !fork || !live) return;
    if (!resolved.some((id) => !known.current.has(id))) return;
    startFork(live, mine.map(toDraft));
  }, [active, mine, resolved, fork, live, startFork]);

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        void save();
      }
    },
    [save],
  );

  const seeded = useCallback(() => setSeed(null), []);
  const drafts = useCallback(
    () => (forkRef.current && live ? draftsOf(live, forkRef.current.doc) : []),
    [live],
  );

  return useMemo(
    () =>
      fork && live
        ? {
            doc: fork.doc,
            provider: { awareness: fork.awareness },
            version: fork.version,
            seed,
            seeded,
            drafts,
            live,
            saving,
            flush,
          }
        : null,
    [fork, live, seed, seeded, drafts, saving, flush],
  );
}
