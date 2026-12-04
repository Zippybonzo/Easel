import { mailChannel } from "@/lib/mail/live";
import { env, waitUntil } from "../cf";
import { noteRoomEmpty, roomListeners } from "../collab/publish";
import { first } from "../db/client";

/** What a tab is told. It then refetches: events carry just enough to say "new mail from…". */
export type MailEvent =
  | { kind: "new"; threadId: string; accountId: string; from: string; subject: string }
  | { kind: "changed"; threadId?: string };

const stub = (workspaceId: string, userId: string) => {
  const ns = env().MAIL_STREAM;
  return ns ? ns.get(ns.idFromName(`${workspaceId}:${userId}`)) : null;
};

/**
 * Hands a WebSocket upgrade (already admitted by src/server/ws.ts) to the member's object. Null
 * when live updates aren't deployed.
 */
export function openMailSocket(
  workspaceId: string,
  userId: string,
  headers: Headers,
): Promise<Response> | null {
  const channel = encodeURIComponent(mailChannel(workspaceId, userId));
  return (
    stub(workspaceId, userId)?.fetch(`https://mail-stream/ws?channel=${channel}`, {
      headers,
    }) ?? null
  );
}

/**
 * Tells the member's open tabs, if they have any. With none connected (no `room_occupancy` row,
 * one cached D1 read) the object is not called at all, so background syncs, the cron and mail
 * to a worker address never wake it for nobody. Never throws.
 */
export async function deliverMail(
  workspaceId: string,
  userId: string,
  event: MailEvent,
): Promise<void> {
  try {
    const target = stub(workspaceId, userId);
    if (!target) return;
    const channel = mailChannel(workspaceId, userId);
    const listeners = await roomListeners(channel);
    if (!listeners.ws) return;
    const res = await target.fetch(
      `https://mail-stream/publish?channel=${encodeURIComponent(channel)}`,
      { method: "POST", body: JSON.stringify(event) },
    );
    const { delivered } = (await res.json().catch(() => ({}))) as { delivered?: number };
    if (!delivered) noteRoomEmpty(channel, listeners);
  } catch (e) {
    console.error("mail publish failed", (e as Error)?.message);
  }
}

/** Fire and forget: mail must never fail because a browser tab couldn't be told. */
export function publishMail(workspaceId: string, userId: string, event: MailEvent): void {
  waitUntil(deliverMail(workspaceId, userId, event));
}

/** Announces a thread that just arrived in the inbox, with who it is from. */
export async function announceNewThread(threadId: string): Promise<void> {
  const t = await first<{
    workspace_id: string;
    user_id: string;
    account_id: string;
    subject: string;
    people_json: string;
    in_inbox: number;
    spam: number;
  }>(
    "SELECT workspace_id, user_id, account_id, subject, people_json, in_inbox, spam FROM mail_threads WHERE id = ?",
    [threadId],
  );
  if (!t) return;
  const people = JSON.parse(t.people_json || "[]") as { name: string }[];
  publishMail(
    t.workspace_id,
    t.user_id,
    t.in_inbox && !t.spam
      ? {
          kind: "new",
          threadId,
          accountId: t.account_id,
          from: people[people.length - 1]?.name ?? "",
          subject: t.subject,
        }
      : { kind: "changed", threadId },
  );
}
