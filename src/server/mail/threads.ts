import { eq } from "drizzle-orm";
import { z } from "zod";
import { waitUntil } from "../cf";
import { all, db } from "../db/client";
import { mailAccounts } from "../db/schema";
import { mirrorThreads } from "./database";
import { providerFor } from "./providers";
import { type MailCtx, applyPatch } from "./store";
import { publishMail } from "./stream";

export const patchSchema = z.object({
  unread: z.boolean().optional(),
  starred: z.boolean().optional(),
  inInbox: z.boolean().optional(),
  trashed: z.boolean().optional(),
  spam: z.boolean().optional(),
  addLabelIds: z.array(z.string().max(40)).max(20).optional(),
  removeLabelIds: z.array(z.string().max(40)).max(20).optional(),
});

/**
 * Changes threads here and on their pages in the Mail database, then mirrors the change to the
 * provider (Gmail, Outlook…) in the background.
 */
export async function patchThreads(
  ctx: MailCtx,
  ids: string[],
  patch: z.infer<typeof patchSchema>,
  _options: { actorId?: string } = {},
): Promise<number> {
  const changed = await applyPatch(ctx, ids, patch);
  if (!changed.length) return 0;
  // The emails' pages show the new state at once: this is what the database views read.
  await mirrorThreads(changed.map((c) => c.id));
  // Other tabs and devices of the same member follow along.
  publishMail(ctx.workspaceId, ctx.userId, { kind: "changed" });
  const remote = changed.filter((c) => c.externalId);
  const { addLabelIds, removeLabelIds, ...provider } = patch;
  const labelsMoved = !!(addLabelIds?.length || removeLabelIds?.length);
  if (remote.length && (Object.keys(provider).length || labelsMoved))
    waitUntil(
      (async () => {
        const accounts = new Map<string, typeof mailAccounts.$inferSelect>();
        const labels = labelsMoved
          ? new Map(
              (
                await all<{ id: string; name: string; color: string }>(
                  "SELECT id, name, color FROM mail_labels WHERE user_id = ?",
                  [ctx.userId],
                )
              ).map((l) => [l.id, l]),
            )
          : null;
        for (const c of remote) {
          if (!accounts.has(c.accountId)) {
            const a = await db()
              .select()
              .from(mailAccounts)
              .where(eq(mailAccounts.id, c.accountId))
              .get();
            if (a) accounts.set(c.accountId, a);
          }
          const account = accounts.get(c.accountId);
          if (!account) continue;
          const p = providerFor(account);
          const fail = (e: unknown) =>
            console.error("mail write-through failed", (e as Error)?.message);
          if (Object.keys(provider).length)
            await p.pushPatch(account, c.externalId!, provider).catch(fail);
          if (labels && p.pushLabels)
            await p
              .pushLabels(
                account,
                c.externalId!,
                (addLabelIds ?? []).flatMap((id) => labels.get(id) ?? []),
                (removeLabelIds ?? []).flatMap((id) => labels.get(id) ?? []),
              )
              .catch(fail);
        }
      })(),
    );
  return changed.length;
}
