"use client";

import { useCallback } from "react";
import { useToast } from "./toast";

export type UndoableOptions = {
  /** What happened, in a few words: "Comment deleted". */
  done: string;
  /** Puts things back. Rejects when it could not. */
  undo: () => Promise<unknown>;
  /** Said when Undo fails. */
  undoFailed?: string;
  /** Runs after a successful Undo, to reload what the screen shows. */
  afterUndo?: () => void | Promise<void>;
};

/**
 * The answer to "are you sure?" for anything the server can put back: do it at once, say what
 * happened, and offer Undo (the toast button, or Ctrl+Z / ⌘Z outside a text field).
 *
 *   const undoable = useUndoable();
 *   await undoable(() => apiDelete(url), { done: "Comment deleted", undo: () => apiPost(restore) });
 *
 * Resolves true when the action went through. A failure shows `failed` (or the server's
 * message) and resolves false, so nothing is offered to undo.
 */
export function useUndoable() {
  const { toast } = useToast();
  return useCallback(
    async (
      action: () => Promise<unknown>,
      { failed, ...options }: UndoableOptions & { failed?: string },
    ): Promise<boolean> => {
      try {
        await action();
      } catch (e) {
        toast(messageOf(e, failed ?? "That didn’t work"), { tone: "error" });
        return false;
      }
      offerUndo(toast, options);
      return true;
    },
    [toast],
  );
}

type Notify = ReturnType<typeof useToast>["toast"];

/** The toast half of `useUndoable`, for an action that already happened. */
export function offerUndo(
  toast: Notify,
  { done, undo, undoFailed, afterUndo }: UndoableOptions,
): void {
  toast(done, {
    action: {
      label: "Undo",
      onClick: () =>
        void undo()
          .then(() => afterUndo?.())
          .catch((e) => toast(messageOf(e, undoFailed ?? "Couldn’t undo that"), { tone: "error" })),
    },
  });
}

const messageOf = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;
