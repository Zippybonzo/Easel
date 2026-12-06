import {
  agentModels,
  defaultOf,
  fastModel,
  imageModels,
  mailModel,
  pickModel,
  toModelRef,
} from "@/ai/models";
import {
  AI_EFFORTS,
  AI_FEATURES,
  type AiCaps,
  type AiClientState,
  type AiFeature,
  type AiGrant,
  type AiModelRef,
  type AiUnavailableReason,
  DEFAULT_AI_CAPS,
  DEFAULT_AI_SETTINGS,
  type WorkspaceAiSettings,
  isAiEffort,
} from "@/ai/types";
import { AppError, forbidden } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { localCached, localDelete, localDeletePrefix } from "../cache/local";
import { all, db } from "../db/client";
import { type WorkspaceRole, platformSettings, workspaceAi } from "../db/schema";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";
import { catalogModels } from "./catalog";
import { modelUnavailable, openRouterConfigured } from "./openrouter";
import { monthSpendMicros } from "./usage";

/**
 * Who may use AI, with which models, and for what.
 *
 * Three layers, each only able to narrow the one above:
 *   1. The platform: an OpenRouter key in the environment and the platform-wide switch.
 *   2. The grant: a platform admin turns AI on for a workspace, picks its models and budget.
 *   3. The settings: the workspace's admins choose features, audiences, models and permissions.
 *
 * `resolveAi` answers all three with one cached row read, so a request pays nothing extra for
 * AI being configurable.
 */

// ---------------------------------------------------------------------------------------------
// Platform-wide settings

export const platformAiSchema = z.object({
  /** The master switch. Off hides AI everywhere without touching any workspace's grant. */
  enabled: z.boolean(),
  /** Models pre-selected when a platform admin first turns AI on for a workspace. */
  defaultModelIds: z.array(z.string().min(3).max(200)).max(60),
  /** Budget pre-filled for a newly enabled workspace. Null is no cap. */
  defaultBudgetMicros: z.number().int().min(0).max(100_000_000_000).nullable(),
});
export type PlatformAi = z.infer<typeof platformAiSchema>;

export const DEFAULT_PLATFORM_AI: PlatformAi = {
  enabled: true,
  defaultModelIds: [],
  defaultBudgetMicros: 20_000_000,
};

const PLATFORM_KEY = "ai";

export function getPlatformAi(): Promise<PlatformAi> {
  return localCached(`psetting:${PLATFORM_KEY}`, 30_000, async () => {
    const row = await db().query.platformSettings.findFirst({
      where: eq(platformSettings.key, PLATFORM_KEY),
    });
    const parsed = platformAiSchema.safeParse(row?.valueJson);
    return parsed.success ? parsed.data : DEFAULT_PLATFORM_AI;
  });
}

export async function setPlatformAi(
  actor: PlatformAdminContext,
  next: PlatformAi,
  ip: string | null,
): Promise<PlatformAi> {
  const before = await getPlatformAi();
  const now = nowIso();
  await db().batch([
    db()
      .insert(platformSettings)
      .values({ key: PLATFORM_KEY, valueJson: next, updatedBy: actor.user.id, updatedAt: now })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { valueJson: next, updatedBy: actor.user.id, updatedAt: now },
      }),
    auditEntry(actor, {
      action: "platform.ai",
      targetType: "platform",
      metadata: { before, after: next },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
  localDeletePrefix("psetting:");
  return next;
}

// ---------------------------------------------------------------------------------------------
// Per-workspace grant and settings

export type WorkspaceAiRecord = {
  grant: AiGrant;
  settings: WorkspaceAiSettings;
  grantedAt: string | null;
  updatedAt: string | null;
};

const NO_GRANT: AiGrant = {
  enabled: false,
  models: [],
  monthlyBudgetMicros: null,
  caps: DEFAULT_AI_CAPS,
};

/** Fills anything a stored (possibly older) settings object is missing from the defaults. */
export function normaliseSettings(
  stored: Partial<WorkspaceAiSettings> | null | undefined,
): WorkspaceAiSettings {
  const s = stored ?? {};
  const d = DEFAULT_AI_SETTINGS;
  const list = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    features: { ...d.features, ...(s.features ?? {}) },
    access: { ...d.access, ...(s.access ?? {}) },
    models: {
      ...d.models,
      ...(s.models ?? {}),
      agent: list(s.models?.agent),
      customAgents: list(s.models?.customAgents),
      effort: isAiEffort(s.models?.effort) ? s.models.effort : d.models.effort,
    },
    permissions: {
      ...d.permissions,
      ...(s.permissions ?? {}),
      excludedTeamspaceIds: list(s.permissions?.excludedTeamspaceIds),
    },
    privacy: { ...d.privacy, ...(s.privacy ?? {}) },
    instructions: typeof s.instructions === "string" ? s.instructions : "",
  };
}

const cacheKey = (workspaceId: string) => `ai:ws:${workspaceId}`;

export function getWorkspaceAi(workspaceId: string): Promise<WorkspaceAiRecord> {
  return localCached(cacheKey(workspaceId), 30_000, async () => {
    const row = await db().query.workspaceAi.findFirst({
      where: eq(workspaceAi.workspaceId, workspaceId),
    });
    if (!row)
      return {
        grant: NO_GRANT,
        settings: normaliseSettings(null),
        grantedAt: null,
        updatedAt: null,
      };
    return {
      grant: {
        enabled: !!row.enabled,
        models: Array.isArray(row.modelsJson) ? row.modelsJson : [],
        monthlyBudgetMicros: row.monthlyBudgetMicros ?? null,
        caps: { ...DEFAULT_AI_CAPS, ...(row.capsJson ?? {}) },
      },
      settings: normaliseSettings(row.settingsJson),
      grantedAt: row.grantedAt ?? null,
      updatedAt: row.updatedAt,
    };
  });
}

export const invalidateWorkspaceAi = (workspaceId: string) => localDelete(cacheKey(workspaceId));

export const grantInputSchema = z.object({
  enabled: z.boolean().optional(),
  /** OpenRouter model ids. Each must exist in the catalog; its details are snapshotted. */
  modelIds: z.array(z.string().min(3).max(200)).max(60).optional(),
  monthlyBudgetMicros: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  caps: z
    .object({
      images: z.boolean(),
      webSearch: z.boolean(),
      customAgents: z.boolean(),
      connectors: z.boolean(),
      api: z.boolean(),
    })
    .partial()
    .optional(),
});
export type GrantInput = z.infer<typeof grantInputSchema>;

/** Platform admin: turn AI on or off for a workspace and choose what it gets. Audited. */
export async function setWorkspaceGrant(
  actor: PlatformAdminContext,
  workspaceId: string,
  input: GrantInput,
  ip: string | null,
): Promise<WorkspaceAiRecord> {
  const before = await getWorkspaceAi(workspaceId);
  let models: AiModelRef[] = before.grant.models;
  if (input.modelIds) {
    const ids = [...new Set(input.modelIds)];
    const found = await catalogModels(ids);
    if (found.length !== ids.length) {
      const missing = ids.filter((id) => !found.some((m) => m.id === id));
      throw new AppError("bad_request", `Not in the OpenRouter catalog: ${missing.join(", ")}`);
    }
    models = found.map(toModelRef);
  }
  const grant: AiGrant = {
    enabled: input.enabled ?? before.grant.enabled,
    models,
    monthlyBudgetMicros:
      input.monthlyBudgetMicros === undefined
        ? before.grant.monthlyBudgetMicros
        : input.monthlyBudgetMicros,
    caps: { ...before.grant.caps, ...(input.caps ?? {}) } as AiCaps,
  };
  const now = nowIso();
  // "Granted" is when AI was switched on for the workspace, and by whom: a budget or model
  // change afterwards is an update, not a new grant.
  const granting = grant.enabled && (!before.grant.enabled || !before.grantedAt);
  const values = {
    enabled: grant.enabled ? 1 : 0,
    modelsJson: grant.models,
    monthlyBudgetMicros: grant.monthlyBudgetMicros,
    capsJson: grant.caps,
    ...(granting ? { grantedBy: actor.user.id, grantedAt: now } : {}),
    updatedBy: actor.user.id,
    updatedAt: now,
  };
  await db().batch([
    db()
      .insert(workspaceAi)
      .values({ workspaceId, settingsJson: {}, createdAt: now, ...values })
      .onConflictDoUpdate({ target: workspaceAi.workspaceId, set: values }),
    auditEntry(actor, {
      action:
        grant.enabled === before.grant.enabled
          ? "workspace.ai.update"
          : grant.enabled
            ? "workspace.ai.enable"
            : "workspace.ai.disable",
      targetType: "workspace",
      targetId: workspaceId,
      workspaceId,
      metadata: {
        enabled: grant.enabled,
        models: grant.models.map((m) => m.id),
        monthlyBudgetMicros: grant.monthlyBudgetMicros,
        caps: grant.caps,
        before: {
          enabled: before.grant.enabled,
          models: before.grant.models.map((m) => m.id),
          monthlyBudgetMicros: before.grant.monthlyBudgetMicros,
        },
      },
      ipHash: ip,
      visibleToWorkspace: true,
    }),
  ] as [any, ...any[]]);
  invalidateWorkspaceAi(workspaceId);
  return getWorkspaceAi(workspaceId);
}

const audience = z.enum(["members", "admins"]);
const modelId = z.string().min(3).max(200);

export const settingsInputSchema = z
  .object({
    features: z.record(z.enum(AI_FEATURES), z.boolean()),
    access: z.object({ use: audience, build: audience, guests: z.boolean() }).partial(),
    models: z
      .object({
        agent: z.array(modelId).max(60),
        customAgents: z.array(modelId).max(60),
        defaultAgent: modelId.nullable(),
        defaultCustomAgent: modelId.nullable(),
        fast: modelId.nullable(),
        mail: modelId.nullable(),
        image: modelId.nullable(),
        effort: z.enum(AI_EFFORTS),
      })
      .partial(),
    permissions: z
      .object({
        excludedTeamspaceIds: z.array(z.string().min(1).max(64)).max(200),
        createPages: z.boolean(),
        editPages: z.boolean(),
        editDatabases: z.boolean(),
        trash: z.boolean(),
        webSearch: z.boolean(),
        reviewEdits: z.boolean(),
      })
      .partial(),
    privacy: z.object({ zeroRetention: z.boolean() }).partial(),
    instructions: z.string().max(4000),
  })
  .partial()
  .strict();
export type SettingsInput = z.infer<typeof settingsInputSchema>;

/** Workspace admin: change how the workspace uses AI. Model picks outside the grant are dropped. */
export async function updateWorkspaceAiSettings(
  workspaceId: string,
  userId: string,
  input: SettingsInput,
): Promise<WorkspaceAiRecord> {
  const current = await getWorkspaceAi(workspaceId);
  const granted = new Set(current.grant.models.map((m) => m.id));
  const keep = (id: string | null | undefined) => (id && granted.has(id) ? id : null);
  const merged = normaliseSettings({
    features: { ...current.settings.features, ...(input.features ?? {}) },
    access: { ...current.settings.access, ...(input.access ?? {}) },
    models: { ...current.settings.models, ...(input.models ?? {}) },
    permissions: { ...current.settings.permissions, ...(input.permissions ?? {}) },
    privacy: { ...current.settings.privacy, ...(input.privacy ?? {}) },
    instructions: input.instructions ?? current.settings.instructions,
  });
  merged.models = {
    agent: merged.models.agent.filter((id) => granted.has(id)),
    customAgents: merged.models.customAgents.filter((id) => granted.has(id)),
    defaultAgent: keep(merged.models.defaultAgent),
    defaultCustomAgent: keep(merged.models.defaultCustomAgent),
    fast: keep(merged.models.fast),
    mail: keep(merged.models.mail),
    image: keep(merged.models.image),
    effort: merged.models.effort,
  };
  if (merged.permissions.excludedTeamspaceIds.length) {
    const ids = [...new Set(merged.permissions.excludedTeamspaceIds)];
    const rows = await all<{ id: string }>(
      `SELECT id FROM teamspaces WHERE workspace_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
      [workspaceId, ...ids],
    );
    merged.permissions.excludedTeamspaceIds = rows.map((r) => r.id);
  }
  const now = nowIso();
  await db()
    .insert(workspaceAi)
    .values({
      workspaceId,
      enabled: 0,
      modelsJson: [],
      capsJson: {},
      settingsJson: merged,
      updatedBy: userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: workspaceAi.workspaceId,
      set: { settingsJson: merged, updatedBy: userId, updatedAt: now },
    });
  invalidateWorkspaceAi(workspaceId);
  return getWorkspaceAi(workspaceId);
}

// ---------------------------------------------------------------------------------------------
// Resolution

const isAdminRole = (role: WorkspaceRole) => role === "owner" || role === "admin";

/** Which grant cap, if any, a feature also needs. */
const CAP_FOR: Partial<Record<AiFeature, keyof AiCaps>> = {
  images: "images",
  customAgents: "customAgents",
  connectors: "connectors",
  api: "api",
};

export type ResolvedAi = {
  workspaceId: string;
  role: WorkspaceRole;
  grant: AiGrant;
  settings: WorkspaceAiSettings;
  /** Null when AI is usable by this person. */
  reason: AiUnavailableReason | null;
  features: Record<AiFeature, boolean>;
  canBuild: boolean;
  models: AiClientState["models"];
};

const NO_FEATURES = Object.fromEntries(AI_FEATURES.map((f) => [f, false])) as Record<
  AiFeature,
  boolean
>;

/** Everything about AI for one person in one workspace. Never throws. */
export async function resolveAi(workspaceId: string, role: WorkspaceRole): Promise<ResolvedAi> {
  const [platform, record] = await Promise.all([getPlatformAi(), getWorkspaceAi(workspaceId)]);
  const { grant, settings } = record;
  const admin = isAdminRole(role);

  const agent = agentModels(grant, settings.models.agent);
  const custom = agentModels(grant, settings.models.customAgents);
  const image = imageModels(grant, !!settings.privacy?.zeroRetention);
  const models: AiClientState["models"] = {
    agent,
    customAgents: custom,
    image,
    defaultAgent: defaultOf(agent, settings.models.defaultAgent),
    defaultCustomAgent: defaultOf(custom, settings.models.defaultCustomAgent),
    fast: fastModel(grant, settings),
    mail: mailModel(grant, settings),
    defaultImage: defaultOf(image, settings.models.image),
    effort: settings.models.effort,
  };

  let reason: AiUnavailableReason | null = null;
  if (!openRouterConfigured()) reason = "not_configured";
  else if (!platform.enabled) reason = "platform_off";
  else if (!grant.enabled) reason = "workspace_off";
  else if (!grant.models.length) reason = "no_models";
  else if (role === "guest" ? !settings.access.guests : settings.access.use === "admins" && !admin)
    reason = "role";
  else if (
    grant.monthlyBudgetMicros !== null &&
    (await monthSpendMicros(workspaceId)) >= grant.monthlyBudgetMicros
  )
    reason = "over_budget";

  const usable = reason === null || reason === "over_budget";
  const features = { ...NO_FEATURES };
  if (usable)
    for (const feature of AI_FEATURES) {
      const cap = CAP_FOR[feature];
      let on = settings.features[feature] && (!cap || grant.caps[cap]);
      // Guests are let in for the editor's writing tools only.
      if (role === "guest" && feature !== "writing") on = false;
      if (feature === "images" && !image.length) on = false;
      if ((feature === "agent" || feature === "qa" || feature === "research") && !agent.length)
        on = false;
      if (feature === "customAgents" && !custom.length) on = false;
      if ((feature === "writing" || feature === "blocks" || feature === "autofill") && !models.fast)
        on = false;
      features[feature] = on;
    }

  return {
    workspaceId,
    role,
    grant,
    settings,
    reason,
    features,
    canBuild: usable && role !== "guest" && (settings.access.build === "members" || admin),
    models,
  };
}

/** The slice of `resolveAi` the browser gets through the app shell. */
export function toClientState(ai: ResolvedAi): AiClientState {
  return {
    enabled: ai.reason === null,
    reason: ai.reason,
    features: ai.features,
    canBuild: ai.canBuild,
    isAdmin: isAdminRole(ai.role),
    models: ai.models,
    permissions: ai.settings.permissions,
  };
}

const REASON_MESSAGE: Record<AiUnavailableReason, string> = {
  not_configured: "AI isn’t set up on this Easel yet",
  platform_off: "AI is turned off on this Easel",
  workspace_off: "AI isn’t turned on for this workspace",
  no_models: "No AI models have been chosen for this workspace yet",
  role: "Only workspace admins can use AI in this workspace",
  over_budget: "This workspace has used its AI budget for the month",
};

/**
 * The guard every AI route calls first. Returns the resolved state, or throws the reason AI
 * (or this feature) is not available to the caller.
 */
export async function requireAi(
  ctx: { workspace: { id: string }; role: WorkspaceRole; scopes?: string[] | null },
  feature: AiFeature,
): Promise<ResolvedAi> {
  const ai = await resolveAi(ctx.workspace.id, ctx.role);
  if (ai.reason === "over_budget") throw new AppError("ai_over_budget", REASON_MESSAGE.over_budget);
  if (ai.reason === "role") throw forbidden(REASON_MESSAGE.role);
  if (ai.reason) throw new AppError("ai_unavailable", REASON_MESSAGE[ai.reason]);
  if (!ai.features[feature]) throw forbidden("That AI feature is turned off in this workspace");
  // A request signed with a personal token is the agent API, whichever route it reaches, so one
  // switch in Settings → AI decides whether code outside Easel may drive AI at all.
  if (ctx.scopes && !ai.features.api)
    throw forbidden("The agent API is turned off in this workspace");
  return ai;
}

/** For background work (queue, cron) where there is no caller: checks the workspace only. */
export async function requireAiForWorkspace(
  workspaceId: string,
  feature: AiFeature,
  role: WorkspaceRole = "member",
): Promise<ResolvedAi> {
  return requireAi({ workspace: { id: workspaceId }, role }, feature);
}

export function requireBuilder(ai: ResolvedAi): void {
  if (!ai.canBuild) throw forbidden("Only workspace admins can set this up here");
}

/** The model a request should run on, given what it asked for. Throws if none is available. */
export function modelFor(
  ai: ResolvedAi,
  use: "agent" | "customAgent" | "fast" | "mail" | "image",
  requested?: string | null,
): string {
  const id =
    use === "agent"
      ? pickModel(ai.models.agent, requested, ai.models.defaultAgent)
      : use === "customAgent"
        ? pickModel(ai.models.customAgents, requested, ai.models.defaultCustomAgent)
        : use === "image"
          ? pickModel(ai.models.image, requested, ai.models.defaultImage)
          : use === "mail"
            ? (ai.models.mail ?? ai.models.fast)
            : ai.models.fast;
  if (!id) throw new AppError("ai_unavailable", REASON_MESSAGE.no_models);
  return id;
}

/**
 * The models background work may try, in order: the one `modelFor` would pick, then the rest
 * of the offered agent models, leaving out any the provider has just said it can't serve. A
 * retired default then costs one failed request per isolate, not every reply until an admin
 * changes it. Never empty while `modelFor` would succeed.
 */
export function liveModels(ai: ResolvedAi, use: "agent" | "customAgent", limit = 3): string[] {
  const first = modelFor(ai, use);
  const offered = (use === "agent" ? ai.models.agent : ai.models.customAgents).map((m) => m.id);
  const ordered = [first, ...offered.filter((id) => id !== first)];
  const live = ordered.filter((id) => !modelUnavailable(id));
  return (live.length ? live : [first]).slice(0, limit);
}

/** Refreshes the saved price and capability snapshots from the catalog (daily cron). */
export async function refreshGrantSnapshots(): Promise<number> {
  const rows = await db().query.workspaceAi.findMany({ where: eq(workspaceAi.enabled, 1) });
  let changed = 0;
  for (const row of rows) {
    const ids = (row.modelsJson ?? []).map((m) => m.id);
    if (!ids.length) continue;
    const fresh = (await catalogModels(ids)).map(toModelRef);
    // A model that left the catalog keeps its last snapshot; requests to it fail with a clear
    // message, and the admin console shows it as retired.
    const next = (row.modelsJson ?? []).map((old) => fresh.find((m) => m.id === old.id) ?? old);
    if (JSON.stringify(next) === JSON.stringify(row.modelsJson)) continue;
    await db()
      .update(workspaceAi)
      .set({ modelsJson: next })
      .where(eq(workspaceAi.workspaceId, row.workspaceId));
    invalidateWorkspaceAi(row.workspaceId);
    changed++;
  }
  return changed;
}
