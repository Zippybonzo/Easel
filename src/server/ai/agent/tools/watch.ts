import { AppError } from "@/lib/errors";
import { all } from "../../../db/client";
import { createWatcher, listWatchers, stopWatcher } from "../../agents/watchers";
import type { AgentTool, ToolContext } from "../types";
import { ToolError, requirePageAccess } from "./access";
import { usableTeamspaceIds } from "./people";

/**
 * “Keep an eye on the Launch plan and tell me if the date moves.” Easel Agent makes a personal
 * watcher for the person: a private custom agent scoped to what they named, which reads, and
 * messages only them (see `agents/watchers.ts`). Three small tools, offered only to Easel Agent
 * in a chat, where a person is asking:
 *
 *  - `watch` makes one. It needs the Custom agents feature and the person’s right to build
 *    agents, and every target goes through the same checks as any page a tool touches (the
 *    person can open it, the workspace has not kept AI out of it, the run’s scope allows it).
 *  - `list_watches` and `stop_watching` show and end the person’s own watchers, and nobody
 *    else’s.
 */

const str = (v: unknown, max = 2000): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const strings = (v: unknown, max: number): string[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim()))]
        .filter(Boolean)
        .slice(0, max)
    : [];

/** The caller shape the agent store wants, for the person this run acts as. */
const callerOf = (ctx: ToolContext) => ({
  workspace: { id: ctx.workspaceId } as never,
  user: ctx.actor.user,
  role: ctx.actor.role,
});

const MAX_TARGETS = 10;

/** A teamspace by id or name among those this run may use. */
async function teamspaceNamed(
  ctx: ToolContext,
  text: string,
): Promise<{ id: string; name: string }> {
  const usable = await usableTeamspaceIds(ctx);
  const rows = (
    await all<{ id: string; name: string }>(
      "SELECT id, name FROM teamspaces WHERE workspace_id = ? AND archived = 0",
      [ctx.workspaceId],
    )
  ).filter((r) => usable.has(r.id));
  const lower = text.toLowerCase();
  const match = rows.find((r) => r.id === text) ?? rows.find((r) => r.name.toLowerCase() === lower);
  if (!match) throw new ToolError(`No teamspace called “${text}” exists, or you can’t open it.`);
  return match;
}

function requireBuilding(ctx: ToolContext) {
  if (ctx.actor.role === "guest") throw new ToolError("Guests can’t use the agent’s tools.");
  if (!ctx.ai.features.customAgents)
    throw new ToolError(
      "Custom agents are turned off in this workspace, so nothing can be watched.",
    );
}

export const watchTool: AgentTool = {
  name: "watch",
  defer: true,
  group: "Watching",
  summary: "Keep an eye on pages or databases and tell the person when they change",
  description:
    "Sets up a personal watcher: it looks at the pages, databases or teamspaces you name and messages the person when something they care about changes. Use when they ask to keep an eye on something or be told when it changes. Pass their wording as `what`. It only tells them; set allow_edits only if they asked it to change things too.",
  parameters: {
    type: "object",
    properties: {
      what: {
        type: "string",
        description: "What they want to hear about, in their words (“if the launch date moves”).",
      },
      page_ids: {
        type: "array",
        items: { type: "string" },
        description: "Pages or databases to watch. A page includes everything inside it.",
      },
      teamspaces: {
        type: "array",
        items: { type: "string" },
        description: "Teamspace names or ids to watch.",
      },
      cadence: {
        type: "string",
        enum: ["soon", "hourly", "daily"],
        description:
          "soon (default): shortly after the changes settle. hourly or daily: one digest.",
      },
      allow_edits: { type: "boolean", description: "Default false." },
    },
    required: ["what"],
    additionalProperties: false,
  },
  kind: "write",
  label: () => "Setting up a watch",
  async run(args, ctx) {
    requireBuilding(ctx);
    if (!ctx.ai.canBuild)
      throw new ToolError(
        "Setting up agents isn’t available to you in this workspace. Ask an admin to allow it.",
      );
    const what = str(args.what, 1000);
    if (!what) throw new ToolError("Say what they want to hear about.");
    const cadence = args.cadence === "hourly" || args.cadence === "daily" ? args.cadence : "soon";

    const pageIds: string[] = [];
    const databaseIds: string[] = [];
    const labels: string[] = [];
    const wanted = strings(args.page_ids, MAX_TARGETS);
    for (const id of wanted) {
      const { page } = await requirePageAccess(ctx, id, "view");
      if (page.databaseId)
        throw new ToolError(
          `“${page.title}” is a row. Watch its database, or the page it sits in, instead.`,
        );
      if (page.kind === "database") databaseIds.push(page.id);
      else if (page.kind === "page") pageIds.push(page.id);
      else throw new ToolError(`“${page.title}” can’t be watched.`);
      labels.push(page.title);
    }
    const teamspaceIds: string[] = [];
    for (const name of strings(args.teamspaces, MAX_TARGETS)) {
      const ts = await teamspaceNamed(ctx, name);
      if (!teamspaceIds.includes(ts.id)) {
        teamspaceIds.push(ts.id);
        labels.push(ts.name);
      }
    }
    if (!labels.length)
      throw new ToolError("Name at least one page, database or teamspace to watch.");

    let row: Awaited<ReturnType<typeof createWatcher>>;
    try {
      row = await createWatcher(callerOf(ctx), ctx.ai, {
        what,
        pageIds,
        databaseIds,
        teamspaceIds,
        labels,
        cadence,
        allowEdits: args.allow_edits === true,
        personName: ctx.actor.user.globalName ?? ctx.actor.user.username,
      });
    } catch (error) {
      if (error instanceof AppError) throw new ToolError(error.message);
      throw error;
    }
    const when =
      cadence === "soon"
        ? "shortly after changes settle"
        : cadence === "hourly"
          ? "in an hourly digest"
          : "in a daily digest";
    return {
      content: `Now watching ${labels.join(", ")} for: ${what}. It will message them ${when} only when something matters, and they can stop it under Watching in the AI hub. Watch id: ${row.id}.`,
      detail: `Watching ${labels[0]}${labels.length > 1 ? ` and ${labels.length - 1} more` : ""}`,
    };
  },
};

export const listWatchesTool: AgentTool = {
  name: "list_watches",
  defer: true,
  group: "Watching",
  summary: "List the watchers this person has set up",
  description:
    "Lists the personal watchers this person has set up: what each watches and how often.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  kind: "read",
  label: () => "Checking what’s being watched",
  async run(_args, ctx) {
    requireBuilding(ctx);
    const watches = await listWatchers(callerOf(ctx));
    if (!watches.length)
      return { content: "They aren’t watching anything yet.", detail: "No watches" };
    return {
      content: JSON.stringify(
        watches.map((w) => ({
          watch_id: w.id,
          what: w.what,
          watching: w.places,
          cadence: w.cadence,
          on: w.enabled,
          last_looked: w.lookedAt,
        })),
      ),
      detail: `${watches.length} ${watches.length === 1 ? "watch" : "watches"}`,
    };
  },
};

export const stopWatchingTool: AgentTool = {
  name: "stop_watching",
  defer: true,
  group: "Watching",
  summary: "Stop one of the person’s watchers",
  description:
    "Stops one of this person’s watchers, by watch_id from list_watches. Only their own can be stopped.",
  parameters: {
    type: "object",
    properties: { watch_id: { type: "string" } },
    required: ["watch_id"],
    additionalProperties: false,
  },
  kind: "write",
  label: () => "Stopping a watch",
  async run(args, ctx) {
    requireBuilding(ctx);
    try {
      const name = await stopWatcher(callerOf(ctx), str(args.watch_id, 64));
      return { content: `Stopped “${name}”. It won’t look at anything again.`, detail: "Stopped" };
    } catch (error) {
      if (error instanceof AppError) throw new ToolError("None of your watches has that id.");
      throw error;
    }
  },
};
