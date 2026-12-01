import { eq } from "drizzle-orm";
import { z } from "zod";
import { waitUntil } from "../cf";
import { db } from "../db/client";
import { mailAccounts } from "../db/schema";
import { type MailCtx, applyPatch } from "./store";
import { publishMail } from "./stream";
import { pushThreadPatch } from "./sync";

export const patchSchema = z.object({
  unread: z.boolean().optional(),
  starred: z.boolean().optional(),
  inInbox: z.boolean().optional(),
  trashed: z.boolean().optional(),
  spam: z.boolean().optional(),
  addLabelIds: z.array(z.string().max(40)).max(20).optional(),
  removeLabelIds: z.array(z.string().max(40)).max(20).optional(),
});

/** Changes threads here, then mirrors the change to Gmail in the background. */
export async function patchThreads(
  ctx: MailCtx,
  ids: string[],
  patch: z.infer<typeof patchSchema>,
): Promise<number> {
  const changed = await applyPatch(ctx, ids, patch);
  // Other tabs and devices of the same member follow along.
  if (changed.length) publishMail(ctx.workspaceId, ctx.userId, { kind: "changed" });
  const remote = changed.filter((c) => c.externalId);
  const { addLabelIds: _a, removeLabelIds: _r, ...provider } = patch;
  if (remote.length && Object.keys(provider).length)
    waitUntil(
      (async () => {
        const accounts = new Map<string, typeof mailAccounts.$inferSelect>();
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
          if (account) await pushThreadPatch(account, c.externalId!, provider);
        }
      })(),
    );
  return changed.length;
}
