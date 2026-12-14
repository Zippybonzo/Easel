import { AppError } from "@/lib/errors";
import { eq } from "drizzle-orm";
import { localCached, localDeletePrefix } from "../cache/local";
import { db } from "../db/client";
import { plans, workspace } from "../db/schema";
import { tenancyEnabled } from "../tenancy/flags";
import {
  FEATURE_KEYS,
  type FeatureKey,
  type PlanDto,
  cheapestPlanWith,
  cleanFeatures,
  featureLabel,
} from "./catalog";

export * from "./catalog";

const PLAN_TTL_MS = 30_000;
export const DEFAULT_PLAN_ID = "free";

type PlanRow = typeof plans.$inferSelect;
type WorkspaceRef = { id: string; planId?: string | null };

export const toPlanDto = (row: PlanRow): PlanDto => ({
  id: row.id,
  name: row.name,
  tagline: row.tagline,
  priceCents: row.priceCents,
  sortOrder: row.sortOrder,
  isPublic: !!row.isPublic,
  quotas: row.quotasJson,
  features: cleanFeatures(row.featuresJson ?? []),
});

/** Every plan, in the order they are shown (smallest first). */
export function listPlans(): Promise<PlanDto[]> {
  return localCached("quota:plans", PLAN_TTL_MS, async () => {
    const rows = await db().select().from(plans).orderBy(plans.sortOrder, plans.id);
    return rows.map(toPlanDto);
  });
}

export async function getPlan(id: string): Promise<PlanDto | null> {
  return (await listPlans()).find((p) => p.id === id) ?? null;
}

/** Drops cached plans and every workspace's resolved limits (they key off the plan). */
export function invalidatePlans(): void {
  localDeletePrefix("quota:");
}

/**
 * The plan a workspace is on. One pointing at a plan that no longer exists falls back to the
 * free plan, so a deleted row never strands anyone without limits.
 */
export async function getWorkspacePlan(ws: WorkspaceRef | string): Promise<PlanDto> {
  let planId: string | null | undefined = typeof ws === "string" ? undefined : ws.planId;
  if (typeof ws === "string") {
    const row = await db().query.workspace.findFirst({
      where: eq(workspace.id, ws),
      columns: { planId: true },
    });
    planId = row?.planId;
  }
  const all = await listPlans();
  const plan =
    all.find((p) => p.id === (planId ?? DEFAULT_PLAN_ID)) ??
    all.find((p) => p.id === DEFAULT_PLAN_ID) ??
    all[0];
  if (!plan) throw new Error("No plans are configured");
  return plan;
}

export type Entitlements = { plan: PlanDto; features: ReadonlySet<FeatureKey> };

/**
 * What a workspace can use. Without multi-tenancy (a self-hosted install with one workspace)
 * there is nothing to sell, so every feature is on.
 */
export async function getEntitlements(ws: WorkspaceRef | string): Promise<Entitlements> {
  const plan = await getWorkspacePlan(ws);
  const features = tenancyEnabled() ? new Set(plan.features) : new Set<FeatureKey>(FEATURE_KEYS);
  return { plan, features };
}

export async function hasFeature(ws: WorkspaceRef | string, feature: FeatureKey): Promise<boolean> {
  return (await getEntitlements(ws)).features.has(feature);
}

/**
 * Throws the 402 the app turns into an upgrade prompt when the workspace's plan lacks a feature.
 * `details` names the feature and the first plan that includes it.
 */
export async function requireFeature(
  ws: WorkspaceRef | string,
  feature: FeatureKey,
): Promise<void> {
  const { plan, features } = await getEntitlements(ws);
  if (features.has(feature)) return;
  const needs = cheapestPlanWith(await listPlans(), feature);
  throw new AppError(
    "plan_required",
    `${featureLabel(feature)} isn't part of the ${plan.name} plan${needs ? `. Upgrade to ${needs.name} to use it.` : "."}`,
    { feature, currentPlan: plan.id, requiredPlan: needs?.id ?? null },
  );
}
