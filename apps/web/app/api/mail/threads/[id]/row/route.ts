import { notFound } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { first } from "@/server/db/client";
import { requireMail } from "@/server/mail/context";

/** GET: the page (row) of a conversation's newest email, to open it in the reader. */
export const GET = route(async (_request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  const row = await first<{ row_id: string }>(
    `SELECT m.row_id FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
      WHERE t.id = ? AND t.workspace_id = ? AND t.user_id = ? AND m.row_id IS NOT NULL
      ORDER BY m.outgoing ASC, m.sent_at DESC LIMIT 1`,
    [id, ctx.workspaceId, ctx.userId],
  );
  if (!row) throw notFound("That email isn’t here any more");
  return json({ rowId: row.row_id });
});
