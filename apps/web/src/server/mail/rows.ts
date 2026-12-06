import type { ChainItem, MailRowDetail } from "@/lib/mail/types";
import { db, first } from "../db/client";
import { getAccount, toAccountDTO } from "./accounts";
import { type MailCtx, getThreadRow, threadMessages } from "./store";

/** What an email's page shows: the email (with its conversation) or the draft behind it. */
export async function rowDetail(ctx: MailCtx, pageId: string): Promise<MailRowDetail | null> {
  const msg = await first<{ id: string; thread_id: string; account_id: string }>(
    "SELECT id, thread_id, account_id FROM mail_messages WHERE row_id = ?",
    [pageId],
  );
  if (msg) {
    const thread = await getThreadRow(ctx, msg.thread_id);
    if (!thread) return null;
    const messages = await threadMessages(msg.thread_id);
    const message = messages.find((m) => m.id === msg.id);
    if (!message) return null;
    const rows = await db().query.mailMessages.findMany({
      where: (m, { eq }) => eq(m.threadId, msg.thread_id),
      columns: { id: true, rowId: true },
    });
    const rowOf = new Map(rows.map((r) => [r.id, r.rowId]));
    const chain: ChainItem[] = messages.map((m) => ({
      messageId: m.id,
      rowId: rowOf.get(m.id) ?? null,
      from: m.from,
      sentAt: m.sentAt,
      outgoing: m.outgoing,
      snippet: m.snippet,
    }));
    const account = await getAccount(ctx, msg.account_id).catch(() => null);
    return {
      kind: "message",
      message,
      thread,
      account: account ? toAccountDTO(account) : null,
      chain,
      messages,
    };
  }
  const draft = await db().query.mailDrafts.findFirst({
    where: (d, { and, eq }) =>
      and(eq(d.rowId, pageId), eq(d.userId, ctx.userId), eq(d.workspaceId, ctx.workspaceId)),
  });
  if (!draft) return null;
  const { listDrafts } = await import("./labels");
  const dto = (await listDrafts(ctx)).find((d) => d.id === draft.id);
  return dto ? { kind: "draft", draft: dto } : null;
}
