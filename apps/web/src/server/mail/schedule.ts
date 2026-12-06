import { badRequest, notFound } from "@/lib/errors";
import type { DraftDTO, DraftInput } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { and, eq, lt } from "drizzle-orm";
import { all, db, raw } from "../db/client";
import { mailDrafts } from "../db/schema";
import { enqueue } from "../queue/producer";
import { mirrorDraft } from "./database";
import { deleteDraft, saveDraft, toDraft } from "./labels";
import { sendMail } from "./send";
import type { MailCtx } from "./store";
import { publishMail } from "./stream";

/**
 * Send later. A scheduled draft is an ordinary draft with `send_at` and `send_state =
 * 'scheduled'`; its page in the Mail database is tagged Scheduled. A delayed queue message
 * sends it when it is due. Queues delay at most 12 hours, so a message for later fires early,
 * sees it isn't time yet and puts itself back. The cron sweep catches any message that was
 * lost, so a scheduled mail is never silently stranded.
 */

const MAX_DELAY_S = 43_200;
const MAX_AHEAD_MS = 366 * 86_400_000;
/** A send that has said "sending" this long without finishing is reported as failed. */
const STUCK_MS = 15 * 60_000;
/** How early a job may run and still send (queue delays are not to the second). */
const EARLY_MS = 30_000;

const mine = (ctx: MailCtx) =>
  and(eq(mailDrafts.workspaceId, ctx.workspaceId), eq(mailDrafts.userId, ctx.userId));

async function ownedDraft(ctx: MailCtx, id: string) {
  const draft = await db()
    .select()
    .from(mailDrafts)
    .where(and(eq(mailDrafts.id, id), mine(ctx)))
    .get();
  if (!draft) throw notFound("Draft not found");
  return draft;
}

async function queueSend(draftId: string, sendAt: string): Promise<void> {
  const wait = Math.ceil((Date.parse(sendAt) - Date.now()) / 1000);
  await enqueue(
    { type: "mail_send_scheduled", draftId, sendAt },
    Math.min(MAX_DELAY_S, Math.max(0, wait)),
  );
}

/** Saves the draft as it stands and schedules it. */
export async function scheduleDraft(
  ctx: MailCtx,
  id: string,
  input: { sendAt: string; draft: DraftInput },
): Promise<DraftDTO> {
  const at = Date.parse(input.sendAt);
  if (Number.isNaN(at)) throw badRequest("Pick a time to send it");
  if (at < Date.now() + 30_000) throw badRequest("Pick a time in the future");
  if (at > Date.now() + MAX_AHEAD_MS) throw badRequest("Schedule it within the next year");
  const d = input.draft;
  if (!d.accountId) throw badRequest("Choose who it’s from");
  if (!d.to.length && !d.cc.length && !d.bcc.length)
    throw badRequest("Add someone to send this to");
  await saveDraft(ctx, id, d);
  const sendAt = new Date(at).toISOString();
  await db()
    .update(mailDrafts)
    .set({ sendAt, sendState: "scheduled", sendError: null, updatedAt: nowIso() })
    .where(eq(mailDrafts.id, id));
  await mirrorDraft(id);
  await queueSend(id, sendAt);
  publishMail(ctx.workspaceId, ctx.userId, { kind: "changed" });
  return toDraft(await ownedDraft(ctx, id));
}

/** Back to an ordinary draft. A send already under way can't be stopped. */
export async function unscheduleDraft(ctx: MailCtx, id: string): Promise<DraftDTO> {
  const draft = await ownedDraft(ctx, id);
  if (draft.sendState === "sending") throw badRequest("It’s already on its way");
  await db()
    .update(mailDrafts)
    .set({ sendAt: null, sendState: null, sendError: null, updatedAt: nowIso() })
    .where(eq(mailDrafts.id, id));
  await mirrorDraft(id);
  publishMail(ctx.workspaceId, ctx.userId, { kind: "changed" });
  return toDraft(await ownedDraft(ctx, id));
}

/** Takes the draft for sending, once: false when someone (or another job) got there first. */
async function claim(id: string, sendAt: string): Promise<boolean> {
  const res = await raw()
    .prepare(
      "UPDATE mail_drafts SET send_state = 'sending', updated_at = ? WHERE id = ? AND send_state = 'scheduled' AND send_at = ?",
    )
    .bind(nowIso(), id, sendAt)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

/** The queue job: send the draft if it is (still) scheduled for this time and due. */
export async function runScheduledSend(draftId: string, sendAt: string): Promise<void> {
  const draft = await db().select().from(mailDrafts).where(eq(mailDrafts.id, draftId)).get();
  // Cancelled, rescheduled or already sent: this message is stale.
  if (!draft || draft.sendState !== "scheduled" || draft.sendAt !== sendAt) return;
  if (Date.parse(sendAt) - Date.now() > EARLY_MS) return void (await queueSend(draftId, sendAt));
  if (!(await claim(draftId, sendAt))) return;
  const ctx: MailCtx = { workspaceId: draft.workspaceId, userId: draft.userId };
  try {
    if (!draft.accountId) throw badRequest("Choose who it’s from");
    await sendMail(ctx, {
      draftId: draft.id,
      accountId: draft.accountId,
      to: draft.toJson as never,
      cc: draft.ccJson as never,
      bcc: draft.bccJson as never,
      subject: draft.subject,
      blocks: draft.blocksJson,
      attachments: draft.attachmentsJson ?? [],
      threadId: draft.threadId,
      replyToMessageId: draft.replyToMessageId,
    });
    publishMail(ctx.workspaceId, ctx.userId, { kind: "changed" });
  } catch (e) {
    // Nothing is retried blindly: the member sees "Failed" on the draft and decides.
    await db()
      .update(mailDrafts)
      .set({
        sendState: "failed",
        sendError: ((e as Error)?.message || "It couldn’t be sent").slice(0, 300),
        updatedAt: nowIso(),
      })
      .where(eq(mailDrafts.id, draftId));
    await mirrorDraft(draftId).catch(() => {});
    publishMail(ctx.workspaceId, ctx.userId, { kind: "changed" });
  }
}

/** Cron: scheduled drafts whose time has passed (a lost queue message), and stuck sends. */
export async function sweepScheduledSends(): Promise<number> {
  const due = await all<{ id: string; send_at: string }>(
    "SELECT id, send_at FROM mail_drafts WHERE send_state = 'scheduled' AND send_at <= ? LIMIT 100",
    [new Date(Date.now() + 60_000).toISOString()],
  );
  for (const d of due)
    await enqueue({ type: "mail_send_scheduled", draftId: d.id, sendAt: d.send_at });
  const stuck = await db()
    .select({ id: mailDrafts.id })
    .from(mailDrafts)
    .where(
      and(
        eq(mailDrafts.sendState, "sending"),
        lt(mailDrafts.updatedAt, new Date(Date.now() - STUCK_MS).toISOString()),
      ),
    );
  for (const d of stuck) {
    // We can't tell whether it left: say so rather than risk sending it twice.
    await db()
      .update(mailDrafts)
      .set({
        sendState: "failed",
        sendError: "We couldn’t confirm it was sent. Check Sent before trying again.",
        updatedAt: nowIso(),
      })
      .where(eq(mailDrafts.id, d.id));
    await mirrorDraft(d.id).catch(() => {});
  }
  return due.length;
}

export { deleteDraft };
