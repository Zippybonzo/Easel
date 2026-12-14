import { bucket } from "./bucket";
import type { FlagContext } from "./flags";

export type Variant = { key: string; weight: number };

export type ExperimentRule = {
  key: string;
  status: "draft" | "running" | "paused" | "concluded";
  variants: Variant[];
  unit: "user" | "workspace";
  planIds: string[];
  trafficPercent: number;
  winner: string | null;
};

export type Assignment = {
  variant: string;
  /** In the experiment: counts toward its results. False for control by default. */
  enrolled: boolean;
};

const control = (rule: ExperimentRule): string => rule.variants[0]?.key ?? "control";

/** The unit an experiment buckets on, if the context has it. */
export const experimentUnit = (rule: ExperimentRule, ctx: FlagContext): string | null =>
  (rule.unit === "workspace" ? ctx.workspaceId : ctx.userId) ?? null;

/**
 * Which variant a context sees. Deterministic: the same unit always gets the same variant
 * while the experiment's weights stay put. Anyone outside the experiment, or while it is not
 * running, sees control. A concluded experiment with a winner shows the winner to everyone.
 */
export function assignVariant(rule: ExperimentRule, ctx: FlagContext): Assignment {
  if (rule.status === "concluded" && rule.winner) return { variant: rule.winner, enrolled: false };
  if (rule.status !== "running") return { variant: control(rule), enrolled: false };
  const unit = experimentUnit(rule, ctx);
  if (!unit) return { variant: control(rule), enrolled: false };
  if (rule.planIds.length && (!ctx.planId || !rule.planIds.includes(ctx.planId)))
    return { variant: control(rule), enrolled: false };
  if (rule.trafficPercent < 100 && bucket(`exp-traffic:${rule.key}`, unit) >= rule.trafficPercent)
    return { variant: control(rule), enrolled: false };
  const total = rule.variants.reduce((n, v) => n + Math.max(0, v.weight), 0);
  if (total <= 0) return { variant: control(rule), enrolled: false };
  // Thousandths, so weights like 33/33/34 are respected closely.
  let point = bucket(`exp-variant:${rule.key}`, unit, 1000) * (total / 1000);
  for (const v of rule.variants) {
    point -= Math.max(0, v.weight);
    if (point < 0) return { variant: v.key, enrolled: true };
  }
  return { variant: control(rule), enrolled: true };
}

export type VariantResult = {
  variant: string;
  exposures: number;
  conversions: number;
  rate: number;
  /** Relative change against control, as a fraction, or null for control and for no data. */
  lift: number | null;
  /** Two-sided p-value against control, or null when it cannot be told yet. */
  pValue: number | null;
};

const phi = (z: number): number => {
  // Abramowitz and Stegun 7.1.26 for the normal CDF.
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
};

/** Two-proportion z-test of a variant against control. */
export function compareToControl(
  c: { exposures: number; conversions: number },
  v: { exposures: number; conversions: number },
): number | null {
  if (c.exposures < 1 || v.exposures < 1) return null;
  const pooled = (c.conversions + v.conversions) / (c.exposures + v.exposures);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / c.exposures + 1 / v.exposures));
  if (se === 0) return null;
  const z = (v.conversions / v.exposures - c.conversions / c.exposures) / se;
  return 2 * (1 - phi(Math.abs(z)));
}

export function summariseResults(
  variants: Variant[],
  counts: Record<string, { exposures: number; conversions: number }>,
): VariantResult[] {
  const base = counts[variants[0]?.key ?? ""] ?? { exposures: 0, conversions: 0 };
  const baseRate = base.exposures ? base.conversions / base.exposures : 0;
  return variants.map((v, i) => {
    const c = counts[v.key] ?? { exposures: 0, conversions: 0 };
    const rate = c.exposures ? c.conversions / c.exposures : 0;
    return {
      variant: v.key,
      exposures: c.exposures,
      conversions: c.conversions,
      rate,
      lift: i === 0 || !baseRate || !c.exposures ? null : rate / baseRate - 1,
      pValue: i === 0 ? null : compareToControl(base, c),
    };
  });
}
