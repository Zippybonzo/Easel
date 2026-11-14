import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { localCached, localDeletePrefix } from "../cache/local";
import { db } from "../db/client";
import { platformSettings } from "../db/schema";
import { type PlatformAdminContext, auditEntry } from "./platform";

/**
 * Requests that need no Discord server can be approved without a person, up to a number of
 * workspaces per requester. Off by default: a new platform starts with every request reviewed.
 */
export const autoApproveSchema = z.object({
  enabled: z.boolean(),
  maxPerPerson: z.number().int().min(1).max(20),
});
export type AutoApprove = z.infer<typeof autoApproveSchema>;

export const DEFAULT_AUTO_APPROVE: AutoApprove = { enabled: false, maxPerPerson: 1 };

const KEY = "auto_approve";

export async function getAutoApprove(): Promise<AutoApprove> {
  return localCached(`psetting:${KEY}`, 15_000, async () => {
    const row = await db().query.platformSettings.findFirst({
      where: eq(platformSettings.key, KEY),
    });
    const parsed = autoApproveSchema.safeParse(row?.valueJson);
    return parsed.success ? parsed.data : DEFAULT_AUTO_APPROVE;
  });
}

export async function setAutoApprove(
  actor: PlatformAdminContext,
  next: AutoApprove,
  ip: string | null,
): Promise<AutoApprove> {
  const before = await getAutoApprove();
  const now = nowIso();
  await db().batch([
    db()
      .insert(platformSettings)
      .values({ key: KEY, valueJson: next, updatedBy: actor.user.id, updatedAt: now })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { valueJson: next, updatedBy: actor.user.id, updatedAt: now },
      }),
    auditEntry(actor, {
      action: "platform.auto_approve",
      targetType: "platform",
      metadata: { before, after: next },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  localDeletePrefix("psetting:");
  return next;
}
