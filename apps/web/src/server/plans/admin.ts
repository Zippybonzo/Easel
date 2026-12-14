import { badRequest, notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { quotaSchema } from "../admin/workspaces";
import { db } from "../db/client";
import { plans } from "../db/schema";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";
import { FEATURE_KEYS, getPlan, invalidatePlans } from "./index";

export const planUpdateSchema = z.object({
  name: z.string().trim().min(1).max(40),
  tagline: z.string().trim().max(120),
  /** US cents per member per month; null for "talk to us". */
  priceCents: z.number().int().min(0).max(1_000_000).nullable(),
  isPublic: z.boolean(),
  quotas: quotaSchema,
  features: z.array(z.enum(FEATURE_KEYS as [string, ...string[]])).max(FEATURE_KEYS.length),
});

export async function updatePlan(
  actor: PlatformAdminContext,
  id: string,
  input: z.infer<typeof planUpdateSchema>,
  ip: string | null,
): Promise<void> {
  const before = await getPlan(id);
  if (!before) throw notFound("No such plan");
  if (id === "free" && !input.isPublic) throw badRequest("The free plan has to stay public");
  await db().batch([
    db()
      .update(plans)
      .set({
        name: input.name,
        tagline: input.tagline,
        priceCents: input.priceCents,
        isPublic: input.isPublic ? 1 : 0,
        quotasJson: input.quotas,
        featuresJson: [...new Set(input.features)],
        updatedAt: nowIso(),
      })
      .where(eq(plans.id, id)),
    auditEntry(actor, {
      action: "plan.update",
      targetType: "plan",
      targetId: id,
      metadata: { before, after: input },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  invalidatePlans();
}
