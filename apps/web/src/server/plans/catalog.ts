import type { PlanQuotas } from "../db/schema/plans";

/**
 * Plan entitlements that gate a feature, and the limits a plan sets. Pure data and helpers, so
 * client components can import it. The plans themselves (which features a plan includes, how big
 * its limits are) are rows in the `plans` table that platform admins edit.
 */

export type { PlanQuotas };

export const FEATURES = [
  {
    key: "page_analytics",
    label: "Page analytics",
    description: "See who viewed a page and when, with trends over time.",
  },
  {
    key: "automations",
    label: "Automations",
    description: "Run actions on a schedule or when a record changes.",
  },
  {
    key: "api_access",
    label: "API and agent access",
    description: "Personal API tokens and the Easel MCP server for your own tools and agents.",
  },
  {
    key: "role_mappings",
    label: "Discord role sync",
    description: "Map Discord roles onto workspace roles and keep them in step.",
  },
  {
    key: "audit_log",
    label: "Audit log",
    description: "A record of admin actions in the workspace.",
  },
  {
    key: "priority_support",
    label: "Priority support",
    description: "Your requests go to the front of the line.",
  },
] as const;

export type FeatureKey = (typeof FEATURES)[number]["key"];

export const FEATURE_KEYS: readonly FeatureKey[] = FEATURES.map((f) => f.key);

export const isFeatureKey = (key: string): key is FeatureKey =>
  (FEATURE_KEYS as readonly string[]).includes(key);

export const featureLabel = (key: string): string =>
  FEATURES.find((f) => f.key === key)?.label ?? key;

const MB = 1024 ** 2;
const GB = 1024 ** 3;

export const QUOTA_KEYS = [
  "storageBytes",
  "perFileBytes",
  "maxPages",
  "maxMembers",
  "maxGuests",
  "guestInvitesPerDay",
  "exportsPerDay",
  "apiTokensPerUser",
] as const satisfies readonly (keyof PlanQuotas)[];

export type QuotaKey = (typeof QUOTA_KEYS)[number];

/** How each limit reads on a plan card. */
export const QUOTA_META: Record<QuotaKey, { label: string; format: "bytes" | "count" }> = {
  storageBytes: { label: "Storage", format: "bytes" },
  perFileBytes: { label: "Largest file", format: "bytes" },
  maxPages: { label: "Pages", format: "count" },
  maxMembers: { label: "Members", format: "count" },
  maxGuests: { label: "Guests", format: "count" },
  guestInvitesPerDay: { label: "Guest invites a day", format: "count" },
  exportsPerDay: { label: "Exports a day", format: "count" },
  apiTokensPerUser: { label: "API tokens each", format: "count" },
};

const trim = (n: number): string => String(Math.round(n * 10) / 10);

export function formatQuota(key: QuotaKey, value: number): string {
  if (QUOTA_META[key].format === "count") return value.toLocaleString("en-US");
  if (value >= 1024 * GB) return `${trim(value / (1024 * GB))} TB`;
  if (value >= GB) return `${trim(value / GB)} GB`;
  return `${trim(value / MB)} MB`;
}

/** "$8" for 800 cents, "Free" for 0, "Custom" for no price. */
export function formatPrice(cents: number | null | undefined): string {
  if (cents == null) return "Custom";
  if (cents === 0) return "Free";
  const dollars = cents / 100;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
}

export type PlanDto = {
  id: string;
  name: string;
  tagline: string;
  priceCents: number | null;
  sortOrder: number;
  isPublic: boolean;
  quotas: PlanQuotas;
  features: FeatureKey[];
};

/** Drops anything that isn't a known feature key, in catalog order. */
export const cleanFeatures = (keys: readonly string[]): FeatureKey[] =>
  FEATURE_KEYS.filter((k) => keys.includes(k));

/** Where usage stands against a limit, as 0..1+ (null when the limit is zero). */
export const usageRatio = (used: number, limit: number): number | null =>
  limit > 0 ? used / limit : null;

/** The first public plan (lowest sort order) that includes a feature. */
export function cheapestPlanWith(plans: readonly PlanDto[], feature: string): PlanDto | null {
  return (
    [...plans]
      .filter((p) => p.isPublic && (p.features as string[]).includes(feature))
      .sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? null
  );
}
