import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { json, timestamps } from "./_shared";

/** The limits a plan sets for a workspace. Same keys as `workspace_quotas`. */
export type PlanQuotas = {
  storageBytes: number;
  perFileBytes: number;
  maxPages: number;
  maxMembers: number;
  maxGuests: number;
  guestInvitesPerDay: number;
  exportsPerDay: number;
  apiTokensPerUser: number;
};

/**
 * A plan a workspace can be on. The id is a stable slug (`free`, `pro`, ...) that other systems
 * (feature flags, analytics) can key on. Limits and entitlements live here as JSON so platform
 * admins can tune them without a deploy; a workspace may still carry its own limits on top
 * (`workspace_quotas.custom`).
 */
export const plans = sqliteTable("plans", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  tagline: text("tagline").notNull().default(""),
  /** Display price per member per month in US cents. Null means "talk to us". */
  priceCents: integer("price_cents"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Whether workspace admins see it as something they can ask to move to. */
  isPublic: integer("is_public", { mode: "number" }).notNull().default(1),
  quotasJson: json<PlanQuotas>("quotas_json").notNull(),
  /** Entitlement keys this plan includes (see `FEATURES` in server/plans/catalog.ts). */
  featuresJson: json<string[]>("features_json").notNull(),
  ...timestamps,
});

export type UpgradeRequestStatus = "pending" | "approved" | "declined" | "withdrawn";

/** A workspace admin asking to move to another plan. There is no payment step yet: an operator decides. */
export const planUpgradeRequests = sqliteTable(
  "plan_upgrade_requests",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    requestedBy: text("requested_by").notNull(),
    fromPlanId: text("from_plan_id").notNull(),
    toPlanId: text("to_plan_id").notNull(),
    /** What the person ran into, e.g. `feature:automations` or `quota:maxPages`. */
    trigger: text("trigger"),
    message: text("message"),
    status: text("status").$type<UpgradeRequestStatus>().notNull().default("pending"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
    reviewNote: text("review_note"),
    ...timestamps,
  },
  (t) => [
    index("plan_upgrade_requests_status_idx").on(t.status, t.createdAt),
    index("plan_upgrade_requests_ws_idx").on(t.workspaceId, t.createdAt),
  ],
);
