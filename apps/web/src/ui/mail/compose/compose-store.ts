"use client";

import { newId } from "@/lib/ids";
import type { DraftDTO, DraftSendState, MailAttachmentRef, Recipient } from "@/lib/mail/types";
import { useSyncExternalStore } from "react";

export type ComposeInit = {
  accountId?: string;
  to?: Recipient[];
  cc?: Recipient[];
  bcc?: Recipient[];
  subject?: string;
  blocks?: unknown[];
  threadId?: string | null;
  replyToMessageId?: string | null;
  draftId?: string | null;
  attachments?: MailAttachmentRef[];
  /** A scheduled (or failed) draft: when it goes, and how that went. */
  sendAt?: string | null;
  sendState?: DraftSendState | null;
  sendError?: string | null;
};

/** What reopening a saved draft (from Drafts, or a Draft page) needs. */
export const initFromDraft = (d: DraftDTO): ComposeInit => ({
  draftId: d.id,
  accountId: d.accountId ?? undefined,
  to: d.to,
  cc: d.cc,
  bcc: d.bcc,
  subject: d.subject,
  blocks: d.blocks,
  threadId: d.threadId,
  replyToMessageId: d.replyToMessageId,
  attachments: d.attachments,
  sendAt: d.sendAt,
  sendState: d.sendState,
  sendError: d.sendError,
});

export type ComposeWindow = {
  /** Identifies the window (and the draft, unless one was resumed). */
  id: string;
  init: ComposeInit;
  minimised: boolean;
  /** Fills the screen instead of sitting in the corner. */
  expanded: boolean;
  /** A reply: the body is the only field that wants the caret. */
  reply: boolean;
  /**
   * Docked inside the open email instead of the corner: the conversation (thread id) it
   * answers. The reader draws it under the messages; the corner host leaves it alone.
   */
  inline: string | null;
};

/** Gmail and Notion Mail stack a few; past this the oldest minimised one makes way. */
export const MAX_WINDOWS = 3;

let windows: ComposeWindow[] = [];
const listeners = new Set<() => void>();

const emit = () => {
  for (const l of listeners) l();
};

function set(next: ComposeWindow[]) {
  windows = next;
  emit();
}

export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const getWindows = () => windows;
export const useComposeWindows = (): ComposeWindow[] =>
  useSyncExternalStore(subscribe, getWindows, () => []);

const floating = (w: ComposeWindow) => w.inline === null;

/** Room for one more window in the corner: past the limit the oldest folded one makes way. */
function makeRoom(list: ComposeWindow[]): ComposeWindow[] {
  let rest = [...list];
  while (rest.filter(floating).length >= MAX_WINDOWS) {
    const corner = rest.filter(floating);
    const drop = corner.find((w) => w.minimised) ?? corner[0]!;
    rest = rest.filter((w) => w !== drop);
  }
  return rest;
}

/**
 * Opens a compose window and returns its id. Opening a draft that is already open focuses it.
 * With `inline`, the window docks inside the open email (the conversation with that id)
 * instead of taking the corner; any earlier reply docked there moves aside on its own.
 */
export function openCompose(init: ComposeInit = {}, options: { inline?: string } = {}): string {
  if (init.draftId) {
    const open = windows.find((w) => w.init.draftId === init.draftId || w.id === init.draftId);
    if (open) {
      restoreCompose(open.id);
      return open.id;
    }
  }
  const win: ComposeWindow = {
    id: init.draftId || newId(),
    init,
    minimised: false,
    expanded: false,
    reply: Boolean(init.replyToMessageId),
    inline: options.inline ?? null,
  };
  if (win.inline) {
    set([...windows, win]);
    return win.id;
  }
  // A new window takes the corner; the others fold into the stack beside it.
  set([
    ...makeRoom(windows).map((w) => (floating(w) ? { ...w, minimised: true, expanded: false } : w)),
    win,
  ]);
  return win.id;
}

/**
 * A docked reply moves to the corner, carrying what was written (`init`, as a draft of the same
 * id). Folded (`minimised`) when it moved because its email closed, so it never takes the
 * caret from whatever the person went on to; in front when they asked for it.
 */
export function undockCompose(id: string, init: ComposeInit, minimised: boolean) {
  const win = windows.find((w) => w.id === id);
  if (!win) return;
  const moved: ComposeWindow = {
    ...win,
    init: { ...init, draftId: id },
    inline: null,
    minimised,
    expanded: false,
    reply: true,
  };
  const rest = makeRoom(windows.filter((w) => w.id !== id));
  set([
    ...(minimised
      ? rest
      : rest.map((w) => (floating(w) ? { ...w, minimised: true, expanded: false } : w))),
    moved,
  ]);
}

/** The reply docked in this conversation, if any (the newest, should there be several). */
export function inlineWindow(list: ComposeWindow[], anchor: string): ComposeWindow | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.inline === anchor) return list[i];
  return undefined;
}

export function closeCompose(id: string) {
  set(windows.filter((w) => w.id !== id));
}

export function minimiseCompose(id: string) {
  set(
    windows.map((w) =>
      w.id === id && floating(w) ? { ...w, minimised: true, expanded: false } : w,
    ),
  );
}

/** Brings a window forward; any other open window folds into the stack. */
export function restoreCompose(id: string) {
  set(
    windows.map((w) =>
      !floating(w)
        ? w
        : w.id === id
          ? { ...w, minimised: false }
          : { ...w, minimised: true, expanded: false },
    ),
  );
}

export function toggleExpandCompose(id: string) {
  set(
    windows.map((w) =>
      !floating(w)
        ? w
        : w.id === id
          ? { ...w, expanded: !w.expanded, minimised: false }
          : w.expanded
            ? { ...w, expanded: false, minimised: true }
            : w,
    ),
  );
}

/** Test seam. */
export function resetCompose() {
  set([]);
}
