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

/** Opens a compose window and returns its id. Opening a draft that is already open focuses it. */
export function openCompose(init: ComposeInit = {}): string {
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
  };
  let rest = [...windows];
  while (rest.length >= MAX_WINDOWS) {
    const drop = rest.find((w) => w.minimised) ?? rest[0]!;
    rest = rest.filter((w) => w !== drop);
  }
  // A new window takes the corner; the others fold into the stack beside it.
  set([...rest.map((w) => ({ ...w, minimised: true, expanded: false })), win]);
  return win.id;
}

export function closeCompose(id: string) {
  set(windows.filter((w) => w.id !== id));
}

export function minimiseCompose(id: string) {
  set(windows.map((w) => (w.id === id ? { ...w, minimised: true, expanded: false } : w)));
}

/** Brings a window forward; any other open window folds into the stack. */
export function restoreCompose(id: string) {
  set(
    windows.map((w) =>
      w.id === id ? { ...w, minimised: false } : { ...w, minimised: true, expanded: false },
    ),
  );
}

export function toggleExpandCompose(id: string) {
  set(
    windows.map((w) =>
      w.id === id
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
