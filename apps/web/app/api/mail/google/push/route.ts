import { all } from "@/server/db/client";
import { readPushBody, verifyPushRequest } from "@/server/mail/google-push";
import { enqueue } from "@/server/queue/producer";

/**
 * Gmail push (Cloud Pub/Sub). Gmail says "this mailbox changed"; we queue a sync for it. Always
 * answers quickly with a 2xx once the request checks out, so Pub/Sub doesn't redeliver.
 */
export async function POST(request: Request) {
  if (!(await verifyPushRequest(request))) return new Response(null, { status: 403 });
  const note = readPushBody(await request.json().catch(() => null));
  if (!note) return new Response(null, { status: 204 });
  const accounts = await all<{ id: string }>(
    "SELECT id FROM mail_accounts WHERE kind = 'gmail' AND status = 'active' AND address = ? AND sync_state != 'needs_reauth'",
    [note.emailAddress],
  );
  for (const a of accounts) await enqueue({ type: "mail_sync", accountId: a.id });
  return new Response(null, { status: 204 });
}
