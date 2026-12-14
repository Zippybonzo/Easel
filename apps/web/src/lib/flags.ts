import { bucket } from "./bucket";

/** What a flag or experiment is evaluated for. All ids optional: a missing one just never matches. */
export type FlagContext = {
  userId?: string | null;
  workspaceId?: string | null;
  planId?: string | null;
};

export type FlagRule = {
  enabled: boolean;
  rolloutPercent: number;
  planIds: string[];
  workspaceIds: string[];
};

/**
 * Whether a flag is on for a context.
 *  1. The kill switch: disabled means off for everyone.
 *  2. A workspace on the allow list is on, whatever its plan or the rollout.
 *  3. A flag limited to some plans is off for the others (this is how a beta is scoped).
 *  4. The rollout: a stable share of workspaces (or of users, outside a workspace).
 */
export function evaluateFlag(key: string, rule: FlagRule, ctx: FlagContext): boolean {
  if (!rule.enabled) return false;
  if (ctx.workspaceId && rule.workspaceIds.includes(ctx.workspaceId)) return true;
  if (rule.planIds.length && (!ctx.planId || !rule.planIds.includes(ctx.planId))) return false;
  if (rule.rolloutPercent >= 100) return true;
  if (rule.rolloutPercent <= 0) return false;
  const unit = ctx.workspaceId ?? ctx.userId;
  if (!unit) return false;
  return bucket(`flag:${key}`, unit) < rule.rolloutPercent;
}

export const FLAG_KEY = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
export const isFlagKey = (v: string): boolean => v.length <= 64 && FLAG_KEY.test(v);

/** Plan ids the console offers for scoping a flag or experiment. The plans table is the source of truth. */
export const KNOWN_PLAN_IDS = ["free", "pro", "business", "enterprise"] as const;
