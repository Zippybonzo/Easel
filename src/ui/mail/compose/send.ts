"use client";

import { ApiError, apiDelete, apiPost, apiPut } from "@/lib/fetcher";
import type { DraftInput, SendInput } from "@/lib/mail/types";
import { type ComposeInit, openCompose } from "./compose-store";
import { formatSendAt } from "./schedule";

/** How long "Undo" is on offer. The mail leaves only when this runs out. */
export const UNDO_SEND_MS = 8000;

type Toaster = {
  toast: (
    message: string,
    options?: {
      action?: { label: string; onClick: () => void };
      tone?: "default" | "error" | "success";
      duration?: number;
    },
  ) => string;
  dismiss: (id: string) => void;
};

const pending = new Set<string>();
export const hasPendingSends = () => pending.size > 0;

/** The compose window's content as a draft, which is also what reopening it needs. */
export const draftFromSend = (input: SendInput): DraftInput => ({
  accountId: input.accountId,
  threadId: input.threadId ?? null,
  replyToMessageId: input.replyToMessageId ?? null,
  to: input.to,
  cc: input.cc ?? [],
  bcc: input.bcc ?? [],
  subject: input.subject,
  blocks: input.blocks,
  attachments: input.attachments ?? [],
});

export const initFromSend = (input: SendInput): ComposeInit => ({
  accountId: input.accountId,
  to: input.to,
  cc: input.cc,
  bcc: input.bcc,
  subject: input.subject,
  blocks: input.blocks,
  threadId: input.threadId,
  replyToMessageId: input.replyToMessageId,
  draftId: input.draftId,
  attachments: input.attachments,
});

/**
 * Sends after a short delay, so there is time to change your mind. The window is already gone;
 * Undo (or ⌘Z) brings it back exactly as it was, and a failed send does the same with the
 * reason, so nothing written is ever lost to a bad connection.
 */
export function sendWithUndo(
  input: SendInput,
  { toast, dismiss }: Toaster,
  hooks: { onSent?: () => void } = {},
): void {
  const key = input.draftId ?? Math.random().toString(36);
  pending.add(key);
  let settled = false;
  let toastId = "";

  const reopen = () => openCompose(initFromSend(input));

  const timer = setTimeout(async () => {
    if (settled) return;
    settled = true;
    dismiss(toastId);
    try {
      await apiPost("/api/mail/send", input);
      pending.delete(key);
      toast("Sent", { tone: "success", duration: 2500 });
      hooks.onSent?.();
    } catch (e) {
      pending.delete(key);
      // Keep the words: save them as a draft and put the window back.
      if (input.draftId)
        await apiPut(`/api/mail/drafts/${input.draftId}`, draftFromSend(input)).catch(() => {});
      reopen();
      toast(
        e instanceof ApiError ? e.message : "Couldn’t send. Check your connection and try again.",
        {
          tone: "error",
        },
      );
    }
  }, UNDO_SEND_MS);

  toastId = toast("Message sent", {
    action: {
      label: "Undo",
      onClick: () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pending.delete(key);
        dismiss(toastId);
        reopen();
      },
    },
  });
}

/**
 * Send later: the draft is saved with its time and the server sends it then. Undo turns it
 * back into the draft it was and reopens it; so does a failure, with the reason.
 */
export async function scheduleWithUndo(
  draftId: string,
  sendAt: Date,
  input: SendInput,
  { toast, dismiss }: Toaster,
  hooks: { onScheduled?: () => void } = {},
): Promise<void> {
  const reopen = (extra: Partial<ComposeInit> = {}) =>
    openCompose({ ...initFromSend({ ...input, draftId }), ...extra });
  try {
    await apiPost(`/api/mail/drafts/${draftId}/schedule`, {
      sendAt: sendAt.toISOString(),
      draft: draftFromSend(input),
    });
  } catch (e) {
    reopen();
    toast(e instanceof ApiError ? e.message : "Couldn’t schedule that. Try again.", {
      tone: "error",
    });
    return;
  }
  hooks.onScheduled?.();
  const id = toast(`Scheduled for ${formatSendAt(sendAt)}`, {
    action: {
      label: "Undo",
      onClick: () => {
        dismiss(id);
        void apiDelete(`/api/mail/drafts/${draftId}/schedule`)
          .then(() => {
            hooks.onScheduled?.();
            reopen();
          })
          .catch((e) =>
            toast(e instanceof ApiError ? e.message : "Couldn’t cancel it", { tone: "error" }),
          );
      },
    },
  });
}

/** Turns a scheduled draft back into an ordinary one (the compose window's "Don't send"). */
export async function unschedule(draftId: string): Promise<void> {
  await apiDelete(`/api/mail/drafts/${draftId}/schedule`);
}

export async function saveDraft(id: string, draft: DraftInput): Promise<void> {
  await apiPut(`/api/mail/drafts/${id}`, draft);
}

export async function deleteDraft(id: string): Promise<void> {
  await apiDelete(`/api/mail/drafts/${id}`).catch(() => {});
}
