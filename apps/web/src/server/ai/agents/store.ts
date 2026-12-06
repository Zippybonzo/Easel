import { badRequest, forbidden, notFound } from "@/lib/errors";
import { hmacHex, sha256Hex } from "@/lib/hash";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { localDelete, localDeletePrefix } from "../../cache/local";
import { env } from "../../cf";
import { all, db, first } from "../../db/client";
import { chunked, placeholders } from "../../db/in-list";
import {
  AGENT_TOOLSETS,
  type AgentConfig,
  type AgentTrigger,
  type aiAgents as AgentsTable,
  aiAgentMutes,
  aiAgents,
} from "../../db/schema";
import { filterVisiblePageIds } from "../../permissions/resolve";
import type { WorkspaceContext } from "../../tenancy/context";
import { roleAtLeast } from "../../tenancy/membership";
import { type ResolvedAi, requireAi, requireBuilder } from "../config";
import { EVENT_CACHE_KEY, NAMES_CACHE_PREFIX } from "./events-cache";
import { ensureAgentPage, ownerOfAgent, setAgentPageArchived, syncAgentPage } from "./page";
import { nextRunFor, validTimezone } from "./schedule";

export type AgentRow = typeof AgentsTable.$inferSelect;

export const MAX_AGENTS = 100;
export const DEFAULT_DAILY_RUN_CAP = 24;
export const DEFAULT_MAX_STEPS = 25;

// ---------------------------------------------------------------------------------------------
// Validation

const id = z.string().min(1).max(64);

/**
 * An agent's icon is drawn in other people's sidebars, so only two shapes are stored: an
 * avatar ("art:<doodle>:<colour>", checked again when drawn) or a short emoji string.
 */
const ICON_ART = /^art:[a-z]{2,20}:[a-z]{2,20}$/;
const iconSchema = z
  .string()
  .trim()
  .max(24)
  .refine(
    (v) => ICON_ART.test(v) || (/^\P{ASCII}+$/u.test(v) && [...v].length <= 8),
    "That isn’t a valid icon",
  );

/** Most pages, databases or teamspaces one watch may name, of each kind. */
export const MAX_WATCH_TARGETS = 20;

const schedule = z.object({
  id: id.optional(),
  type: z.literal("schedule"),
  every: z.enum(["hour", "day", "weekday", "week", "month"]),
  checkIn: z.boolean().optional(),
  hour: z.number().int().min(0).max(23).optional(),
  weekday: z.number().int().min(0).max(6).optional(),
  day: z.number().int().min(1).max(31).optional(),
  timezone: z.string().max(64).optional(),
  prompt: z.string().max(2000).optional(),
});

export const triggerSchema = z.discriminatedUnion("type", [
  schedule,
  z.object({
    id: id.optional(),
    type: z.enum(["page_created", "page_updated"]),
    teamspaceId: id.nullable().optional(),
    parentPageId: id.nullable().optional(),
    prompt: z.string().max(2000).optional(),
  }),
  z.object({
    id: id.optional(),
    type: z.enum(["row_created", "row_updated"]),
    databaseId: id,
    prompt: z.string().max(2000).optional(),
  }),
  z.object({
    id: id.optional(),
    type: z.literal("comment_mention"),
    prompt: z.string().max(2000).optional(),
  }),
  z.object({
    id: id.optional(),
    type: z.literal("webhook"),
    prompt: z.string().max(2000).optional(),
  }),
  z.object({
    id: id.optional(),
    type: z.literal("watch"),
    targets: z.object({
      pageIds: z.array(id).max(MAX_WATCH_TARGETS),
      databaseIds: z.array(id).max(MAX_WATCH_TARGETS),
      teamspaceIds: z.array(id).max(MAX_WATCH_TARGETS),
    }),
    cadence: z.enum(["soon", "hourly", "daily"]),
    what: z.string().max(1000).optional(),
    hour: z.number().int().min(0).max(23).optional(),
    timezone: z.string().max(64).optional(),
  }),
]);

const idList = (max: number) => z.array(id).max(max);

export const configSchema = z.object({
  toolsets: z.array(z.enum(AGENT_TOOLSETS)).max(AGENT_TOOLSETS.length),
  access: z.object({
    scope: z.enum(["creator", "selected"]),
    pageIds: idList(50),
    teamspaceIds: idList(50),
  }),
  subAgentIds: idList(8),
  connectionIds: idList(12),
  skillIds: idList(12),
  maxSteps: z.number().int().min(1).max(100),
  starters: z.array(z.string().trim().min(1).max(200)).max(6),
  conversation: z.enum(["threads", "continuous"]).optional(),
  mentionReply: z.enum(["thread", "private", "auto", "off"]).optional(),
  dailyRunCap: z.number().int().min(1).max(200).optional(),
  notifyUserIds: idList(20).optional(),
  mayMessage: z.enum(["creator", "talked", "anyone", "involved"]).optional(),
  origin: z.literal("watch").optional(),
  messageLimits: z
    .object({
      runsFromMessages: z.number().int().min(0).max(200).optional(),
      messagesToPeople: z.number().int().min(0).max(100).optional(),
      messagesPerPerson: z.number().int().min(0).max(50).optional(),
      checkIns: z.number().int().min(0).max(48).optional(),
    })
    .optional(),
});

export const agentInputSchema = z.object({
  name: z.string().trim().min(1, "Give the agent a name").max(80),
  description: z.string().trim().max(400).default(""),
  icon: iconSchema.nullable().optional(),
  instructions: z.string().max(8000).default(""),
  model: z.string().min(3).max(200).nullable().optional(),
  config: configSchema,
  triggers: z.array(triggerSchema).max(8).default([]),
  visibility: z.enum(["workspace", "private"]).default("workspace"),
  enabled: z.boolean().default(true),
});
export type AgentInput = z.infer<typeof agentInputSchema>;

export const agentPatchSchema = agentInputSchema
  .partial()
  .extend({ config: configSchema.partial().optional() })
  .strict();
export type AgentPatch = z.infer<typeof agentPatchSchema>;

export const defaultConfig = (): AgentConfig => ({
  toolsets: ["search", "read"],
  access: { scope: "creator", pageIds: [], teamspaceIds: [] },
  subAgentIds: [],
  connectionIds: [],
  skillIds: [],
  maxSteps: DEFAULT_MAX_STEPS,
  starters: [],
});

/** The `watched` map as stored, with anything that is not an ISO time left out. */
function watchedMarks(stored: unknown): Record<string, string> | undefined {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(stored))
    if (typeof value === "string" && !Number.isNaN(Date.parse(value))) out[key] = value;
  return Object.keys(out).length ? out : undefined;
}

/** Reads a stored config defensively: older or hand-edited rows must never break a run. */
export function normaliseConfig(stored: Partial<AgentConfig> | null | undefined): AgentConfig {
  const d = defaultConfig();
  const s = stored ?? {};
  const list = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    toolsets: list(s.toolsets).filter((t): t is AgentConfig["toolsets"][number] =>
      (AGENT_TOOLSETS as readonly string[]).includes(t),
    ),
    access: {
      scope: s.access?.scope === "selected" ? "selected" : "creator",
      pageIds: list(s.access?.pageIds),
      teamspaceIds: list(s.access?.teamspaceIds),
    },
    subAgentIds: list(s.subAgentIds),
    connectionIds: list(s.connectionIds),
    skillIds: list(s.skillIds),
    maxSteps:
      typeof s.maxSteps === "number"
        ? Math.min(100, Math.max(1, Math.trunc(s.maxSteps)))
        : d.maxSteps,
    starters: list(s.starters).slice(0, 6),
    // Unset reads as one continuing conversation; "threads" is kept only when chosen.
    conversation: s.conversation === "threads" ? "threads" : undefined,
    mentionReply:
      s.mentionReply === "thread" || s.mentionReply === "private" || s.mentionReply === "off"
        ? s.mentionReply
        : undefined,
    dailyRunCap:
      typeof s.dailyRunCap === "number" ? Math.min(200, Math.max(1, s.dailyRunCap)) : undefined,
    notifyUserIds: list(s.notifyUserIds),
    mayMessage:
      s.mayMessage === "talked" || s.mayMessage === "anyone" || s.mayMessage === "involved"
        ? s.mayMessage
        : undefined,
    origin: s.origin === "watch" ? "watch" : undefined,
    watched: watchedMarks(s.watched),
    messageLimits:
      s.messageLimits && typeof s.messageLimits === "object" ? s.messageLimits : undefined,
  };
}

type WatchTrigger = Extract<AgentTrigger, { type: "watch" }>;

/** How many things a watch points at. A watch with none would see nothing. */
export const watchTargetCount = (t: WatchTrigger): number =>
  t.targets.pageIds.length + t.targets.databaseIds.length + t.targets.teamspaceIds.length;

/** What a watch looks at, as one string: when it changes, the watch starts its look from now. */
const watchKey = (t: WatchTrigger): string =>
  JSON.stringify([
    [...t.targets.pageIds].sort(),
    [...t.targets.databaseIds].sort(),
    [...t.targets.teamspaceIds].sort(),
  ]);

/**
 * Stamps a new watch with “last looked now”, so it reports what changes from here on and not
 * everything that ever changed. A watch keeps its stamp when the agent is saved; pointing it at
 * something else starts it afresh; a removed watch leaves no stamp behind.
 */
export function withWatchMarks(
  config: AgentConfig,
  triggers: AgentTrigger[],
  prior: AgentTrigger[] = [],
  now = nowIso(),
): AgentConfig {
  const before = new Map(
    prior.filter((t): t is WatchTrigger => t.type === "watch").map((t) => [t.id, watchKey(t)]),
  );
  const watched: Record<string, string> = {};
  for (const t of triggers) {
    if (t.type !== "watch") continue;
    const kept = config.watched?.[t.id];
    watched[t.id] = kept && before.get(t.id) === watchKey(t) ? kept : now;
  }
  return { ...config, watched: Object.keys(watched).length ? watched : undefined };
}

/** Gives every trigger an id and drops what cannot work (a bad timezone). */
export function cleanTriggers(input: z.infer<typeof triggerSchema>[]): AgentTrigger[] {
  const seen = new Set<string>();
  return input.map((t) => {
    // A repeated id would make "which trigger fired?" ambiguous, so the repeat gets a new one.
    const wanted = t.id && !seen.has(t.id) ? t.id : newId();
    seen.add(wanted);
    const withId = { ...t, id: wanted } as AgentTrigger;
    if (withId.type === "schedule") {
      if (withId.timezone && !validTimezone(withId.timezone))
        throw badRequest("That timezone isn’t recognised");
      if (withId.every === "week" && withId.weekday === undefined) withId.weekday = 1;
      if (withId.every === "month" && withId.day === undefined) withId.day = 1;
      if (withId.every !== "hour" && withId.hour === undefined) withId.hour = 9;
    }
    if (withId.type === "watch") {
      if (withId.timezone && !validTimezone(withId.timezone))
        throw badRequest("That timezone isn’t recognised");
      const unique = (list: string[]) => [...new Set(list)];
      withId.targets = {
        pageIds: unique(withId.targets.pageIds),
        databaseIds: unique(withId.targets.databaseIds),
        teamspaceIds: unique(withId.targets.teamspaceIds),
      };
      if (!watchTargetCount(withId))
        throw badRequest("Choose at least one page, database or teamspace to watch");
      withId.what = withId.what?.trim() || undefined;
      if (withId.cadence === "daily") withId.hour ??= 9;
      else {
        withId.hour = undefined;
        withId.timezone = undefined;
      }
    }
    return withId;
  });
}

// ---------------------------------------------------------------------------------------------
// DTO

export type AgentDTO = {
  id: string;
  name: string;
  description: string;
  icon: string | null;
  instructions: string;
  model: string | null;
  config: AgentConfig;
  triggers: AgentTrigger[];
  visibility: "workspace" | "private";
  enabled: boolean;
  archived: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  hasWebhook: boolean;
  createdBy: string;
  creator: { id: string; name: string; avatarUrl: string | null } | null;
  canEdit: boolean;
  lastRun?: { status: string; startedAt: string } | null;
  /** The last time it acted on its own (a schedule, event, webhook or message), if it has. */
  lastAuto?: { at: string; trigger: string; summary: string | null } | null;
  /** People it messaged who have not answered yet (only shown to those who can edit it). */
  waitingOn?: string[];
  muted?: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Whether this person may change the agent (not whether they may build new ones). */
export function canEditAgent(
  row: Pick<AgentRow, "createdBy" | "visibility">,
  ctx: { user: { id: string }; role: WorkspaceContext["role"] },
): boolean {
  if (row.createdBy === ctx.user.id) return true;
  return row.visibility === "workspace" && roleAtLeast(ctx.role, "admin");
}

export function toAgentDTO(
  row: AgentRow,
  ctx: { user: { id: string }; role: WorkspaceContext["role"] },
  extras: {
    creator?: AgentDTO["creator"];
    lastRun?: AgentDTO["lastRun"];
    lastAuto?: AgentDTO["lastAuto"];
    waitingOn?: string[];
    muted?: boolean;
    canBuild: boolean;
  },
): AgentDTO {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    icon: row.icon,
    instructions: row.instructions,
    model: row.model,
    config: normaliseConfig(row.configJson),
    triggers: row.triggersJson ?? [],
    visibility: row.visibility,
    enabled: !!row.enabled,
    archived: !!row.archived,
    nextRunAt: row.nextRunAt,
    lastRunAt: row.lastRunAt,
    hasWebhook: !!row.webhookTokenHash,
    createdBy: row.createdBy,
    creator: extras.creator ?? null,
    canEdit: extras.canBuild && canEditAgent(row, ctx),
    lastRun: extras.lastRun,
    lastAuto: extras.lastAuto,
    waitingOn: extras.waitingOn,
    muted: extras.muted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// ---------------------------------------------------------------------------------------------
// Reads

type Caller = Pick<WorkspaceContext, "workspace" | "user" | "role">;

const visibleTo = (ctx: Caller) =>
  and(
    eq(aiAgents.workspaceId, ctx.workspace.id),
    or(eq(aiAgents.visibility, "workspace"), eq(aiAgents.createdBy, ctx.user.id)),
  );

/** An agent this person may see. Another workspace's id, or someone's private agent, is a 404. */
export async function getAgentFor(ctx: Caller, agentId: string): Promise<AgentRow> {
  const row = await db().query.aiAgents.findFirst({
    where: and(eq(aiAgents.id, agentId), visibleTo(ctx)),
  });
  if (!row) throw notFound("Agent not found");
  return row;
}

export async function getAgentForEdit(ctx: Caller, agentId: string): Promise<AgentRow> {
  const row = await getAgentFor(ctx, agentId);
  if (!canEditAgent(row, ctx))
    throw forbidden("Only the agent’s creator or a workspace admin can change it");
  return row;
}

async function creatorsOf(rows: AgentRow[]): Promise<Map<string, AgentDTO["creator"]>> {
  const ids = [...new Set(rows.map((r) => r.createdBy))];
  const out = new Map<string, AgentDTO["creator"]>();
  for (const slice of chunked(ids)) {
    const found = await all<{
      id: string;
      username: string;
      global_name: string | null;
      avatar_url: string | null;
    }>(
      `SELECT id, username, global_name, avatar_url FROM users WHERE id IN (${placeholders(slice)})`,
      slice,
    );
    for (const u of found)
      out.set(u.id, { id: u.id, name: u.global_name || u.username, avatarUrl: u.avatar_url });
  }
  return out;
}

export async function listAgents(
  ctx: Caller,
  options: { archived?: boolean; withLastRun?: boolean; ai: ResolvedAi },
): Promise<AgentDTO[]> {
  const rows = await db()
    .select()
    .from(aiAgents)
    .where(and(visibleTo(ctx), eq(aiAgents.archived, options.archived ? 1 : 0)))
    .limit(MAX_AGENTS + 20);
  // Without `withLastRun` this is one indexed read (the sidebar's list); creators and runs are for the gallery.
  const creators = options.withLastRun
    ? await creatorsOf(rows)
    : new Map<string, AgentDTO["creator"]>();
  const lastRuns = new Map<string, { status: string; startedAt: string }>();
  const lastAutos = new Map<string, NonNullable<AgentDTO["lastAuto"]>>();
  const waiting = new Map<string, string[]>();
  if (options.withLastRun && rows.length) {
    const found = await all<{ id: string; status: string | null; started_at: string | null }>(
      `SELECT a.id,
         (SELECT r.status FROM ai_runs r WHERE r.agent_id = a.id AND r.parent_run_id IS NULL ORDER BY r.started_at DESC LIMIT 1) AS status,
         (SELECT r.started_at FROM ai_runs r WHERE r.agent_id = a.id AND r.parent_run_id IS NULL ORDER BY r.started_at DESC LIMIT 1) AS started_at
       FROM ai_agents a WHERE a.workspace_id = ? AND a.archived = ?`,
      [ctx.workspace.id, options.archived ? 1 : 0],
    );
    for (const f of found)
      if (f.status && f.started_at)
        lastRuns.set(f.id, { status: f.status, startedAt: f.started_at });
    const autos = await all<{
      agent_id: string;
      at: string;
      trigger: string;
      summary: string | null;
    }>(
      `SELECT r.agent_id, r.started_at AS at, r.trigger, r.summary FROM ai_runs r
        WHERE r.workspace_id = ? AND r.id IN (
          SELECT (SELECT r2.id FROM ai_runs r2 WHERE r2.agent_id = a.id AND r2.parent_run_id IS NULL
                    AND r2.trigger IN ('schedule','event','webhook','mention','message') ORDER BY r2.started_at DESC LIMIT 1)
            FROM ai_agents a WHERE a.workspace_id = ? AND a.archived = 0)`,
      [ctx.workspace.id, ctx.workspace.id],
    );
    for (const a of autos)
      lastAutos.set(a.agent_id, { at: a.at, trigger: a.trigger, summary: a.summary });
    // Who an agent wrote to and has not heard back from: its latest message to them is newer than their last reply.
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const sentTo = await all<{
      agent_id: string;
      target_id: string;
      at: string;
      name: string | null;
    }>(
      `SELECT a.agent_id, a.target_id, MAX(a.created_at) AS at, COALESCE(u.global_name, u.username) AS name
         FROM ai_actions a LEFT JOIN users u ON u.id = a.target_id
        WHERE a.workspace_id = ? AND a.tool = 'message_person' AND a.created_at >= ? GROUP BY a.agent_id, a.target_id LIMIT 200`,
      [ctx.workspace.id, since],
    );
    if (sentTo.length) {
      const replies = await all<{ agent_id: string; user_id: string; at: string }>(
        `SELECT t.agent_id, t.user_id, MAX(m.created_at) AS at FROM ai_threads t JOIN ai_messages m ON m.thread_id = t.id
          WHERE t.workspace_id = ? AND t.last_message_at >= ? AND m.role = 'user' AND t.agent_id IS NOT NULL GROUP BY t.agent_id, t.user_id`,
        [ctx.workspace.id, since],
      );
      const lastReply = new Map(replies.map((r) => [`${r.agent_id}:${r.user_id}`, r.at]));
      for (const s of sentTo)
        if ((lastReply.get(`${s.agent_id}:${s.target_id}`) ?? "") < s.at)
          waiting.set(s.agent_id, [...(waiting.get(s.agent_id) ?? []), s.name ?? "someone"]);
    }
  }
  return rows
    .map((row) =>
      toAgentDTO(row, ctx, {
        creator: creators.get(row.createdBy) ?? null,
        lastRun: options.withLastRun ? (lastRuns.get(row.id) ?? null) : undefined,
        lastAuto: options.withLastRun ? (lastAutos.get(row.id) ?? null) : undefined,
        waitingOn:
          options.withLastRun && canEditAgent(row, ctx) ? (waiting.get(row.id) ?? []) : undefined,
        canBuild: options.ai.canBuild,
      }),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getAgentDTO(ctx: Caller, agentId: string, ai: ResolvedAi): Promise<AgentDTO> {
  const row = await getAgentFor(ctx, agentId);
  const creators = await creatorsOf([row]);
  const muted = !!(await db().query.aiAgentMutes.findFirst({
    where: and(eq(aiAgentMutes.userId, ctx.user.id), eq(aiAgentMutes.agentId, row.id)),
  }));
  return toAgentDTO(row, ctx, {
    creator: creators.get(row.createdBy) ?? null,
    canBuild: ai.canBuild,
    muted,
  });
}

// ---------------------------------------------------------------------------------------------
// References: everything an agent points at must belong to this workspace, and be something the
// person saving it could see themselves (otherwise saving an agent would be a way to probe ids).

async function checkReferences(
  ctx: Caller,
  wanted: AgentConfig,
  wantedTriggers: AgentTrigger[],
  selfId: string | null,
  /**
   * What the agent already pointed at before this edit. Those references were checked when they
   * were made, and may be ones the editor cannot see (the creator's private page or personal
   * connection), so an admin switching the agent off or renaming it is not stopped by them.
   */
  prior?: { config: AgentConfig; triggers: AgentTrigger[] },
): Promise<void> {
  const ws = ctx.workspace.id;
  const had = (list: string[] | undefined) => new Set(list ?? []);
  const fresh = (list: string[], old: Set<string>) => list.filter((x) => !old.has(x));
  const oldConfig = prior?.config;
  const config: AgentConfig = {
    ...wanted,
    connectionIds: fresh(wanted.connectionIds, had(oldConfig?.connectionIds)),
    subAgentIds: fresh(wanted.subAgentIds, had(oldConfig?.subAgentIds)),
    access: {
      ...wanted.access,
      teamspaceIds: fresh(wanted.access.teamspaceIds, had(oldConfig?.access.teamspaceIds)),
      pageIds: fresh(wanted.access.pageIds, had(oldConfig?.access.pageIds)),
    },
    notifyUserIds: fresh(wanted.notifyUserIds ?? [], had(oldConfig?.notifyUserIds)),
  };
  const oldTriggerKeys = new Set(
    (prior?.triggers ?? []).flatMap((t) =>
      t.type === "row_created" || t.type === "row_updated"
        ? [`db:${t.databaseId}`]
        : t.type === "page_created" || t.type === "page_updated"
          ? [`page:${t.parentPageId ?? ""}`, `ts:${t.teamspaceId ?? ""}`]
          : t.type === "watch"
            ? [
                ...t.targets.pageIds.map((x) => `watch-page:${x}`),
                ...t.targets.databaseIds.map((x) => `watch-page:${x}`),
                ...t.targets.teamspaceIds.map((x) => `watch-ts:${x}`),
              ]
            : [],
    ),
  );
  const triggers = wantedTriggers.filter((t) =>
    t.type === "row_created" || t.type === "row_updated"
      ? !oldTriggerKeys.has(`db:${t.databaseId}`)
      : t.type === "page_created" || t.type === "page_updated"
        ? !(
            oldTriggerKeys.has(`page:${t.parentPageId ?? ""}`) &&
            oldTriggerKeys.has(`ts:${t.teamspaceId ?? ""}`)
          )
        : t.type === "watch",
  );

  if (config.connectionIds.length) {
    const found = await all<{ id: string }>(
      `SELECT id FROM ai_connections WHERE workspace_id = ? AND id IN (${placeholders(config.connectionIds)})
         AND (owner_id IS NULL OR owner_id = ?)`,
      [ws, ...config.connectionIds, ctx.user.id],
    );
    if (found.length !== new Set(config.connectionIds).size)
      throw badRequest("One of the connected tools isn’t available to you");
  }

  if (selfId && wanted.subAgentIds.includes(selfId)) throw badRequest("An agent can’t call itself");
  if (config.subAgentIds.length) {
    const found = await db()
      .select({ id: aiAgents.id })
      .from(aiAgents)
      .where(
        and(inArray(aiAgents.id, config.subAgentIds), eq(aiAgents.archived, 0), visibleTo(ctx)),
      );
    if (found.length !== new Set(config.subAgentIds).size)
      throw badRequest("One of the agents it should call isn’t available");
  }
  if (selfId && config.subAgentIds.length && (await reaches(ws, config.subAgentIds, selfId)))
    throw badRequest("Those agents already call this one, which would loop");

  if (config.access.teamspaceIds.length) {
    const ids = [...new Set(config.access.teamspaceIds)];
    const found = await all<{ id: string }>(
      `SELECT id FROM teamspaces WHERE workspace_id = ? AND id IN (${placeholders(ids)})`,
      [ws, ...ids],
    );
    if (found.length !== ids.length) throw badRequest("One of the teamspaces wasn’t found");
  }

  const pageIds = new Set(config.access.pageIds);
  const teamspaceIds = new Set<string>();
  for (const t of triggers) {
    if (t.type === "watch") {
      // Only what is newly pointed at is checked: a watch the creator could once see stays
      // saveable by an admin who cannot (see `prior` above).
      for (const x of [...t.targets.pageIds, ...t.targets.databaseIds])
        if (!oldTriggerKeys.has(`watch-page:${x}`)) pageIds.add(x);
      for (const x of t.targets.teamspaceIds)
        if (!oldTriggerKeys.has(`watch-ts:${x}`)) teamspaceIds.add(x);
    }
    if (t.type === "row_created" || t.type === "row_updated") pageIds.add(t.databaseId);
    if ((t.type === "page_created" || t.type === "page_updated") && t.parentPageId)
      pageIds.add(t.parentPageId);
    if ((t.type === "page_created" || t.type === "page_updated") && t.teamspaceId) {
      const ts = await first<{ id: string }>(
        "SELECT id FROM teamspaces WHERE id = ? AND workspace_id = ?",
        [t.teamspaceId, ws],
      );
      if (!ts) throw badRequest("That teamspace wasn’t found");
    }
  }
  if (teamspaceIds.size) {
    const ids = [...teamspaceIds];
    const found = await all<{ id: string }>(
      `SELECT id FROM teamspaces WHERE workspace_id = ? AND id IN (${placeholders(ids)})`,
      [ws, ...ids],
    );
    if (found.length !== ids.length) throw badRequest("One of the teamspaces wasn’t found");
  }
  if (pageIds.size) {
    const ids = [...pageIds];
    const inWorkspace = await all<{ id: string }>(
      `SELECT id FROM pages WHERE workspace_id = ? AND id IN (${placeholders(ids)})`,
      [ws, ...ids],
    );
    if (inWorkspace.length !== ids.length) throw badRequest("One of the pages wasn’t found");
    const visible = await filterVisiblePageIds(ctx.user, ids);
    if (visible.size !== ids.length) throw badRequest("One of the pages wasn’t found");
  }

  if (config.notifyUserIds?.length) {
    const ids = [...new Set(config.notifyUserIds)];
    const found = await all<{ user_id: string }>(
      `SELECT user_id FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND user_id IN (${placeholders(ids)})`,
      [ws, ...ids],
    );
    if (found.length !== ids.length)
      throw badRequest("You can only notify members of this workspace");
  }
}

/** Does any agent in `fromIds` (transitively) call `target`? */
async function reaches(workspaceId: string, fromIds: string[], target: string): Promise<boolean> {
  const rows = await db()
    .select({ id: aiAgents.id, config: aiAgents.configJson })
    .from(aiAgents)
    .where(and(eq(aiAgents.workspaceId, workspaceId), eq(aiAgents.archived, 0)));
  const edges = new Map(rows.map((r) => [r.id, normaliseConfig(r.config).subAgentIds]));
  const seen = new Set<string>();
  const stack = [...fromIds];
  while (stack.length) {
    const next = stack.pop()!;
    if (next === target) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    stack.push(...(edges.get(next) ?? []));
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Writes

export const invalidateAgentEvents = () => {
  localDelete(EVENT_CACHE_KEY);
  // The names an @mention can match change with every save, rename, switch-off or archive.
  localDeletePrefix(NAMES_CACHE_PREFIX);
};

/** The parts of a schedule that decide when it fires (not its id or its prompt). */
const scheduleKey = (triggers: AgentTrigger[]) =>
  JSON.stringify(
    triggers.flatMap((t) =>
      t.type === "schedule"
        ? [[t.every, t.hour ?? null, t.weekday ?? null, t.day ?? null, t.timezone ?? null]]
        : t.type === "watch" && t.cadence !== "soon"
          ? [[t.cadence, t.hour ?? null, t.timezone ?? null]]
          : [],
    ),
  );

function nextRunAtFor(triggers: AgentTrigger[], enabled: boolean, archived: boolean) {
  return enabled && !archived ? nextRunFor(triggers) : null;
}

export async function createAgent(
  ctx: Caller,
  input: AgentInput,
  options: { ai?: ResolvedAi } = {},
): Promise<AgentRow> {
  const ai = options.ai ?? (await requireAi(ctx, "customAgents"));
  requireBuilder(ai);
  const count = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM ai_agents WHERE workspace_id = ? AND archived = 0",
    [ctx.workspace.id],
  );
  if ((count?.n ?? 0) >= MAX_AGENTS)
    throw badRequest(
      `A workspace can have up to ${MAX_AGENTS} agents. Archive one you no longer use.`,
    );
  const triggers = cleanTriggers(input.triggers);
  const config = withWatchMarks(normaliseConfig(input.config), triggers);
  await checkReferences(ctx, config, triggers, null);
  const now = nowIso();
  const row: AgentRow = {
    id: newId(),
    workspaceId: ctx.workspace.id,
    name: input.name,
    description: input.description,
    icon: input.icon ?? null,
    instructions: input.instructions,
    model: await allowedModel(ai, input.model),
    configJson: config,
    triggersJson: triggers,
    visibility: input.visibility,
    enabled: input.enabled ? 1 : 0,
    nextRunAt: nextRunAtFor(triggers, input.enabled, false),
    webhookTokenHash: null,
    createdBy: ctx.user.id,
    archived: 0,
    lastRunAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await db().insert(aiAgents).values(row);
  invalidateAgentEvents();
  // Its page for personality and memory, made now so it is there to open. A failure here is not
  // the agent's: the page is made again the first time it is needed.
  await ensureAgentPage(ownerOfAgent(row)).catch((e) => console.error("agent page not made", e));
  return row;
}

/** A model the workspace offers to custom agents, or null to follow the workspace default. */
async function allowedModel(
  ai: ResolvedAi,
  model: string | null | undefined,
): Promise<string | null> {
  if (!model) return null;
  if (!ai.models.customAgents.some((m) => m.id === model))
    throw badRequest("That model isn’t available to custom agents in this workspace");
  return model;
}

export async function updateAgent(
  ctx: Caller,
  agentId: string,
  patch: AgentPatch,
  options: { ai?: ResolvedAi } = {},
): Promise<AgentRow> {
  const ai = options.ai ?? (await requireAi(ctx, "customAgents"));
  requireBuilder(ai);
  const row = await getAgentForEdit(ctx, agentId);
  const triggers = patch.triggers ? cleanTriggers(patch.triggers) : (row.triggersJson ?? []);
  const config = withWatchMarks(
    patch.config
      ? normaliseConfig({ ...normaliseConfig(row.configJson), ...patch.config })
      : normaliseConfig(row.configJson),
    triggers,
    row.triggersJson ?? [],
  );
  // Only a creator may widen or narrow who can see a private agent.
  if (patch.visibility && patch.visibility !== row.visibility && row.createdBy !== ctx.user.id)
    throw forbidden("Only the creator can change who an agent is shared with");
  const enabled = patch.enabled === undefined ? !!row.enabled : patch.enabled;
  await checkReferences(ctx, config, triggers, row.id, {
    config: normaliseConfig(row.configJson),
    triggers: row.triggersJson ?? [],
  });
  // Saving a rename or a new instruction must not push a due run later: the next run is only
  // worked out again when the schedule itself, or whether the agent is on, has changed.
  const sameTiming =
    enabled === !!row.enabled &&
    scheduleKey(triggers) === scheduleKey(row.triggersJson ?? []) &&
    (row.nextRunAt !== null || !enabled);
  const set: Partial<AgentRow> = {
    name: patch.name ?? row.name,
    description: patch.description ?? row.description,
    icon: patch.icon === undefined ? row.icon : patch.icon,
    instructions: patch.instructions ?? row.instructions,
    model: patch.model === undefined ? row.model : await allowedModel(ai, patch.model),
    configJson: config,
    triggersJson: triggers,
    visibility: patch.visibility ?? row.visibility,
    enabled: enabled ? 1 : 0,
    nextRunAt: sameTiming ? row.nextRunAt : nextRunAtFor(triggers, enabled, !!row.archived),
    // A webhook address stops working when the webhook trigger is taken away.
    webhookTokenHash: triggers.some((t) => t.type === "webhook") ? row.webhookTokenHash : null,
    updatedAt: nowIso(),
  };
  await db()
    .update(aiAgents)
    .set(set)
    .where(and(eq(aiAgents.id, row.id), eq(aiAgents.workspaceId, ctx.workspace.id)));
  invalidateAgentEvents();
  const saved = { ...row, ...set } as AgentRow;
  // Its page follows the name, the emoji and who the agent is shared with.
  await syncAgentPage(row, saved, ctx.user.id).catch((e) => console.error("agent page sync", e));
  return saved;
}

export async function setAgentEnabled(
  ctx: Caller,
  agentId: string,
  enabled: boolean,
  ai: ResolvedAi,
) {
  return updateAgent(ctx, agentId, { enabled }, { ai });
}

export async function archiveAgent(
  ctx: Caller,
  agentId: string,
  archived: boolean,
  ai?: ResolvedAi,
) {
  const resolved = ai ?? (await requireAi(ctx, "customAgents"));
  requireBuilder(resolved);
  const row = await getAgentForEdit(ctx, agentId);
  await db()
    .update(aiAgents)
    .set({
      archived: archived ? 1 : 0,
      // An archived agent never runs; restoring it leaves it switched off until someone turns it on.
      enabled: archived ? 0 : row.enabled,
      nextRunAt: null,
      webhookTokenHash: archived ? null : row.webhookTokenHash,
      updatedAt: nowIso(),
    })
    .where(and(eq(aiAgents.id, row.id), eq(aiAgents.workspaceId, ctx.workspace.id)));
  invalidateAgentEvents();
  // Its page goes to Trash and comes back with it.
  await setAgentPageArchived(ctx.workspace.id, row.id, archived, ctx.user.id).catch((e) =>
    console.error("agent page archive", e),
  );
}

export async function duplicateAgent(
  ctx: Caller,
  agentId: string,
  ai?: ResolvedAi,
): Promise<AgentRow> {
  const resolved = ai ?? (await requireAi(ctx, "customAgents"));
  requireBuilder(resolved);
  const source = await getAgentFor(ctx, agentId);
  const config = normaliseConfig(source.configJson);
  // A copy starts private and switched off: it should not start running before it is reviewed,
  // and it must not inherit the original's webhook.
  return createAgent(
    ctx,
    {
      name: `${source.name} copy`.slice(0, 80),
      description: source.description,
      icon: source.icon,
      instructions: source.instructions,
      model: source.model,
      config,
      triggers: (source.triggersJson ?? []).map(({ id: _id, ...t }) => t) as AgentInput["triggers"],
      visibility: "private",
      enabled: false,
    },
    { ai: resolved },
  );
}

// ---------------------------------------------------------------------------------------------
// Webhook token: random, shown once, stored as a hash.

export const HOOK_PREFIX = "eah_";

export async function hashHookToken(token: string): Promise<string> {
  // Keyed with the session secret so a leaked database cannot be used to check guesses offline.
  const secret = env().SESSION_SECRET;
  return secret ? hmacHex(secret, `agent-hook:${token}`) : sha256Hex(`agent-hook:${token}`);
}

export function newHookToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `${HOOK_PREFIX}${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function hookUrl(token: string): string {
  return `${env().APP_URL?.replace(/\/$/, "") ?? ""}/api/ai/hooks/${token}`;
}

/** Makes (or replaces) the agent's webhook token. The token is returned once and never stored. */
export async function rotateWebhook(
  ctx: Caller,
  agentId: string,
  ai?: ResolvedAi,
): Promise<{ token: string; url: string }> {
  const resolved = ai ?? (await requireAi(ctx, "customAgents"));
  requireBuilder(resolved);
  const row = await getAgentForEdit(ctx, agentId);
  const token = newHookToken();
  await db()
    .update(aiAgents)
    .set({ webhookTokenHash: await hashHookToken(token), updatedAt: nowIso() })
    .where(and(eq(aiAgents.id, row.id), eq(aiAgents.workspaceId, ctx.workspace.id)));
  return { token, url: hookUrl(token) };
}

export async function revokeWebhook(ctx: Caller, agentId: string, ai?: ResolvedAi): Promise<void> {
  const resolved = ai ?? (await requireAi(ctx, "customAgents"));
  requireBuilder(resolved);
  const row = await getAgentForEdit(ctx, agentId);
  await db()
    .update(aiAgents)
    .set({ webhookTokenHash: null, updatedAt: nowIso() })
    .where(and(eq(aiAgents.id, row.id), eq(aiAgents.workspaceId, ctx.workspace.id)));
}
