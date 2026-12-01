import { env, waitUntil } from "../cf";
import { first } from "../db/client";

/** What a tab is told. It then refetches: events carry just enough to say "new mail from…". */
export type MailEvent =
  | { kind: "new"; threadId: string; accountId: string; from: string; subject: string }
  | { kind: "changed"; threadId?: string };

const stub = (workspaceId: string, userId: string) => {
  const ns = env().MAIL_STREAM;
  return ns ? ns.get(ns.idFromName(`${workspaceId}:${userId}`)) : null;
};

/** Opens the member's event stream (the SSE response). Null when streaming isn't deployed. */
export function openMailStream(workspaceId: string, userId: string, signal: AbortSignal) {
  return (
    stub(workspaceId, userId)?.fetch(new Request("https://mail-stream/stream", { signal })) ?? null
  );
}

/** Fire and forget: mail must never fail because a browser tab couldn't be told. */
export function publishMail(workspaceId: string, userId: string, event: MailEvent): void {
  const target = stub(workspaceId, userId);
  if (!target) return;
  waitUntil(
    target
      .fetch("https://mail-stream/publish", { method: "POST", body: JSON.stringify(event) })
      .then(() => undefined)
      .catch((e) => console.error("mail publish failed", (e as Error)?.message)),
  );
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
