import { badRequest, notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { and, desc, eq, sql } from "drizzle-orm";
import { all, db, run as runSql } from "../../db/client";
import { chunked, placeholders } from "../../db/in-list";
import { type AgentTrigger, aiAgents } from "../../db/schema";
import { filterVisiblePageIds } from "../../permissions/resolve";
import type { WorkspaceContext } from "../../tenancy/context";
import type { ResolvedAi } from "../config";
import {
  type AgentInput,
  type AgentRow,
  createAgent,
  invalidateAgentEvents,
  normaliseConfig,
} from "./store";

/**
 * Personal watchers: what “Keep an eye on the Launch plan and tell me if the date moves” makes.
 *
 * A watcher is an ordinary custom agent, so it runs, is metered and is capped like any other,
 * with the settings that keep it personal:
 *   - private, so only its creator sees or runs it, and `config.origin = "watch"`, which is what
 *     files it under “Watching” in the hub instead of the agent gallery;
 *   - scoped to exactly the targets (on top of what its creator may open);
 *   - one continuing conversation, so it remembers what it has already told them;
 *   - may message only its creator;
 *   - read tools and `message_person`, and no write tools unless they asked for them.
 */

type Caller = Pick<WorkspaceContext, "workspace" | "user" | "role">;
type WatchTrigger = Extract<AgentTrigger, { type: "watch" }>;

/** Watchers one person may have at once, on top of the workspace’s limit on agents. */
export const MAX_WATCHES_PER_PERSON = 10;
const WATCH_STEPS = 12;
const WATCH_DAILY_RUNS = 12;

export type WatcherInput = {
  /** Their wording: what they want to hear about. */
  what: string;
  pageIds: string[];
  databaseIds: string[];
  teamspaceIds: string[];
  /** Names of what is watched, for the agent’s name and instructions. */
  labels: string[];
  cadence: WatchTrigger["cadence"];
  /** They asked for it to make changes too, not only to tell them. */
  allowEdits: boolean;
  personName: string;
};

const IS_WATCH = "json_extract(config_json, '$.origin') = 'watch'";

/** The agent a watch becomes. `createAgent` checks the targets and the person’s right to build. */
export async function createWatcher(
  ctx: Caller,
  ai: ResolvedAi,
  input: WatcherInput,
): Promise<AgentRow> {
  const mine = await all<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ai_agents WHERE workspace_id = ? AND created_by = ? AND archived = 0 AND ${IS_WATCH}`,
    [ctx.workspace.id, ctx.user.id],
  );
  if ((mine[0]?.n ?? 0) >= MAX_WATCHES_PER_PERSON)
    throw badRequest(
      `You can watch up to ${MAX_WATCHES_PER_PERSON} things at once. Stop one you no longer need first.`,
    );
  const what = input.what.trim().slice(0, 1000);
  const first = input.labels[0] ?? "the workspace";
  const more = input.labels.length - 1;
  const name = `Watching “${first.slice(0, 48)}”${more > 0 ? ` and ${more} more` : ""}`;
  const places = input.labels.slice(0, 6).join(", ");
  const instructions = [
    `You are a personal watcher for ${input.personName}. You keep an eye on ${places}${input.labels.length > 6 ? " and more" : ""} and tell them about changes that matter to them.`,
    `They asked to hear about: ${what}`,
    "Each time you are woken you are given a digest of what changed since you last looked. Most digests need nothing from you: reply that there is nothing to do. When a change matches what they asked about, or is clearly important, tell them once, with message_person: say what changed, why it matters, and link the page.",
    input.allowEdits
      ? "They have also allowed you to make changes in the workspace when something moves. Do so only when it is plainly what they asked for."
      : "You only tell them. Do not change anything in the workspace.",
  ].join("\n\n");

  const input_: AgentInput = {
    name,
    description: what.slice(0, 300),
    icon: null,
    instructions,
    model: null,
    config: {
      toolsets: [
        "search",
        "read",
        "messages",
        ...(input.allowEdits ? ["write_pages", "write_databases"] : []),
      ] as AgentInput["config"]["toolsets"],
      access: {
        scope: "selected",
        pageIds: [...input.pageIds, ...input.databaseIds],
        teamspaceIds: input.teamspaceIds,
      },
      subAgentIds: [],
      connectionIds: [],
      skillIds: [],
      maxSteps: WATCH_STEPS,
      starters: [],
      conversation: "continuous",
      mayMessage: "creator",
      origin: "watch",
      dailyRunCap: WATCH_DAILY_RUNS,
    },
    triggers: [
      {
        type: "watch",
        targets: {
          pageIds: input.pageIds,
          databaseIds: input.databaseIds,
          teamspaceIds: input.teamspaceIds,
        },
        cadence: input.cadence,
        what,
        ...(input.cadence === "daily" ? { hour: 9 } : {}),
      },
    ],
    visibility: "private",
    enabled: true,
  };
  return createAgent(ctx, input_, { ai });
}

export type WatchDTO = {
  id: string;
  name: string;
  /** What they asked to hear about. */
  what: string | null;
  cadence: WatchTrigger["cadence"];
  /** What it watches, by name (a page they can no longer open reads as such). */
  places: string[];
  enabled: boolean;
  /** When it last looked. */
  lookedAt: string | null;
  createdAt: string;
};

type Row = typeof aiAgents.$inferSelect;

const watchOf = (row: Row): WatchTrigger | undefined =>
  (row.triggersJson ?? []).find((t): t is WatchTrigger => t.type === "watch");

/** The person’s own watchers, newest first. */
export async function listWatchers(ctx: Caller): Promise<WatchDTO[]> {
  const full = await db()
    .select()
    .from(aiAgents)
    .where(
      and(
        eq(aiAgents.workspaceId, ctx.workspace.id),
        eq(aiAgents.createdBy, ctx.user.id),
        eq(aiAgents.archived, 0),
        sql.raw(IS_WATCH),
      ),
    )
    .orderBy(desc(aiAgents.createdAt))
    .limit(50);
  if (!full.length) return [];
  const pageIds = [
    ...new Set(
      full.flatMap((r) => {
        const w = watchOf(r);
        return w ? [...w.targets.pageIds, ...w.targets.databaseIds] : [];
      }),
    ),
  ];
  const titles = new Map<string, string>();
  const visible = await filterVisiblePageIds(ctx.user, pageIds);
  for (const slice of chunked(pageIds, 80))
    for (const p of await all<{ id: string; title: string | null }>(
      `SELECT id, title FROM pages WHERE workspace_id = ? AND id IN (${placeholders(slice)})`,
      [ctx.workspace.id, ...slice],
    ))
      titles.set(p.id, visible.has(p.id) ? p.title || "Untitled" : "A page you can’t open");
  const teamspaces = new Map(
    (
      await all<{ id: string; name: string }>(
        "SELECT id, name FROM teamspaces WHERE workspace_id = ?",
        [ctx.workspace.id],
      )
    ).map((t) => [t.id, t.name]),
  );
  return full.map((row) => {
    const w = watchOf(row);
    const config = normaliseConfig(row.configJson);
    return {
      id: row.id,
      name: row.name,
      what: w?.what ?? null,
      cadence: w?.cadence ?? "soon",
      places: w
        ? [
            ...w.targets.pageIds.map((id) => titles.get(id) ?? "A page you can’t open"),
            ...w.targets.databaseIds.map((id) => titles.get(id) ?? "A database you can’t open"),
            ...w.targets.teamspaceIds.map((id) => teamspaces.get(id) ?? "A teamspace"),
          ]
        : [],
      enabled: !!row.enabled,
      lookedAt: w ? (config.watched?.[w.id] ?? null) : null,
      createdAt: row.createdAt,
    };
  });
}

/**
 * Stops a watch: it is archived, so it never runs again and leaves the Watching list. Only its
 * creator may, whatever else they are: a watch is personal, and an admin who can edit other
 * people’s agents has no business ending someone’s private watch from here.
 */
export async function stopWatcher(ctx: Caller, agentId: string): Promise<string> {
  const found = await all<{ id: string; name: string; created_by: string }>(
    `SELECT id, name, created_by FROM ai_agents WHERE id = ? AND workspace_id = ? AND archived = 0 AND ${IS_WATCH}`,
    [agentId, ctx.workspace.id],
  );
  const row = found[0];
  // Someone else’s watch is as good as not there: its id must not confirm that it exists.
  if (!row) throw notFound("No watch with that id");
  if (row.created_by !== ctx.user.id) throw notFound("No watch with that id");
  await runSql(
    "UPDATE ai_agents SET archived = 1, enabled = 0, next_run_at = NULL, webhook_token_hash = NULL, updated_at = ? WHERE id = ? AND workspace_id = ? AND created_by = ?",
    [nowIso(), row.id, ctx.workspace.id, ctx.user.id],
  );
  invalidateAgentEvents();
  return row.name;
}
