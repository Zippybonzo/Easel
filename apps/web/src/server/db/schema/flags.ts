import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { json } from "./_shared";

/**
 * Feature flags, managed in the admin console. A flag is a kill switch (`enabled`), optionally
 * narrowed to some plans (`planIds`, for betas), opened to named workspaces whatever the rest
 * says (`workspaceIds`), and rolled out to a share of workspaces (`rolloutPercent`).
 */
export const featureFlags = sqliteTable("feature_flags", {
  key: text("key").primaryKey(),
  description: text("description").notNull().default(""),
  enabled: integer("enabled").notNull().default(0),
  rolloutPercent: integer("rollout_percent").notNull().default(100),
  /** Plan ids (`plans.id`) the flag is limited to. Empty means every plan. */
  planIds: json<string[]>("plan_ids").notNull(),
  /** Workspaces that always get the flag while it is enabled, for dogfooding and betas. */
  workspaceIds: json<string[]>("workspace_ids").notNull(),
  archivedAt: text("archived_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by"),
});

/**
 * A/B experiments. Assignment is a hash of the experiment key and the unit, so it is sticky
 * without a row per person; the exposure and conversion tables exist only to count.
 */
export const experiments = sqliteTable(
  "experiments",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status")
      .$type<"draft" | "running" | "paused" | "concluded">()
      .notNull()
      .default("draft"),
    /** `[{ key: "control", weight: 50 }, { key: "new", weight: 50 }]`; the first is control. */
    variantsJson: json<{ key: string; weight: number }[]>("variants_json").notNull(),
    unit: text("unit").$type<"user" | "workspace">().notNull().default("workspace"),
    planIds: json<string[]>("plan_ids").notNull(),
    trafficPercent: integer("traffic_percent").notNull().default(100),
    /** The event name that counts as a conversion, such as `upgrade_requested`. */
    goal: text("goal").notNull().default(""),
    winner: text("winner"),
    startedAt: text("started_at"),
    endedAt: text("ended_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    createdBy: text("created_by"),
  },
  (t) => [index("experiments_status_idx").on(t.status)],
);

export const experimentExposures = sqliteTable(
  "experiment_exposures",
  {
    experimentId: text("experiment_id").notNull(),
    unitId: text("unit_id").notNull(),
    variant: text("variant").notNull(),
    firstSeenAt: text("first_seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.experimentId, t.unitId] })],
);

export const experimentConversions = sqliteTable(
  "experiment_conversions",
  {
    experimentId: text("experiment_id").notNull(),
    unitId: text("unit_id").notNull(),
    event: text("event").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.experimentId, t.unitId, t.event] })],
);
