import type { AgentConfig, AgentTrigger } from "@/server/db/schema";

/** Shared, client-safe helpers for the custom agent screens. No React, no server imports at runtime. */

export type { AgentDTO } from "@/server/ai/agents/store";
export type { ConnectionDTO } from "@/server/ai/connections/store";

export const AGENT_TOOLSETS = [
  "search",
  "read",
  "write_pages",
  "write_databases",
  "web",
  "images",
  "notify",
  "messages",
] as const satisfies readonly AgentConfig["toolsets"][number][];
export type Toolset = (typeof AGENT_TOOLSETS)[number];

export const TOOLSET_INFO: Record<Toolset, { label: string; hint: string }> = {
  search: { label: "Search", hint: "Find pages and database rows by what they say." },
  read: { label: "Read pages", hint: "Open pages and databases to read them in full." },
  write_pages: { label: "Write pages", hint: "Create pages and edit existing ones." },
  write_databases: { label: "Edit databases", hint: "Add rows and change their properties." },
  web: { label: "Browse the web", hint: "Search the web and read what it finds." },
  images: { label: "Make images", hint: "Generate images and put them in pages." },
  notify: { label: "Send notifications", hint: "Tell people about something in their Inbox." },
  messages: {
    label: "Message agents and people",
    hint: "Hand work to other agents, and start a conversation with a person when something needs them. Both are limited each day.",
  },
};

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`;
const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

export type TriggerNames = {
  teamspace?: (id: string) => string | undefined;
  database?: (id: string) => string | undefined;
  page?: (id: string) => string | undefined;
};

/** “Launch plan”, “Launch plan and Tasks”, “4 places”: what a watch looks at, for a line of text. */
export function watchTargetsLabel(
  targets: { pageIds: string[]; databaseIds: string[]; teamspaceIds: string[] },
  names: TriggerNames = {},
): string {
  const labels = [
    ...targets.pageIds.map((id) => names.page?.(id) ?? "a page"),
    ...targets.databaseIds.map((id) => names.database?.(id) ?? "a database"),
    ...targets.teamspaceIds.map((id) => names.teamspace?.(id) ?? "a teamspace"),
  ];
  if (labels.length === 0) return "nothing yet";
  if (labels.length === 1) return labels[0] as string;
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.length} places`;
}

/** "Every Monday at 9:00 AM", "When a row is added to Art tasks": the line on a card and in the editor. */
export function triggerSummary(t: AgentTrigger, names: TriggerNames = {}): string {
  switch (t.type) {
    case "schedule": {
      const at = t.hour === undefined ? "" : ` at ${hourLabel(t.hour)}`;
      const base =
        t.every === "hour"
          ? "Every hour"
          : t.every === "day"
            ? `Every day${at}`
            : t.every === "weekday"
              ? `Every weekday${at}`
              : t.every === "week"
                ? `Every ${WEEKDAYS[t.weekday ?? 1]}${at}`
                : `On the ${ordinal(t.day ?? 1)} of each month${at}`;
      return t.checkIn ? `Check in: ${base.charAt(0).toLowerCase()}${base.slice(1)}` : base;
    }
    case "page_created":
    case "page_updated": {
      const verb = t.type === "page_created" ? "created" : "edited";
      const where = t.teamspaceId
        ? ` in ${names.teamspace?.(t.teamspaceId) ?? "a teamspace"}`
        : t.parentPageId
          ? " under a page"
          : "";
      return `When a page is ${verb}${where}`;
    }
    case "row_created":
      return `When a row is added to ${names.database?.(t.databaseId) ?? "a database"}`;
    case "row_updated":
      return `When a row changes in ${names.database?.(t.databaseId) ?? "a database"}`;
    case "comment_mention":
      return "When someone mentions it in a comment";
    case "webhook":
      return "When its webhook is called";
    case "watch": {
      const when =
        t.cadence === "soon"
          ? "once edits settle"
          : t.cadence === "hourly"
            ? "an hourly digest"
            : `a daily digest at ${hourLabel(t.hour ?? 9)}`;
      return `Watches ${watchTargetsLabel(t.targets, names)}: ${when}`;
    }
  }
}

export function triggersSummary(triggers: AgentTrigger[], names?: TriggerNames): string {
  if (!triggers.length) return "Runs when someone asks";
  const first = triggerSummary(triggers[0]!, names);
  return triggers.length > 1 ? `${first} and ${triggers.length - 1} more` : first;
}

export const TRIGGER_TYPES: {
  type: AgentTrigger["type"] | "checkin";
  label: string;
  hint: string;
}[] = [
  { type: "schedule", label: "On a schedule", hint: "Every hour, day, week or month." },
  {
    type: "checkin",
    label: "Check in",
    hint: "Looks at what it is responsible for and acts only if something needs it.",
  },
  {
    type: "page_created",
    label: "A page is created",
    hint: "Anywhere, in a teamspace, or under a page.",
  },
  {
    type: "page_updated",
    label: "A page is edited",
    hint: "Runs once the edits settle, not on every keystroke.",
  },
  { type: "row_created", label: "A row is added", hint: "To a database you choose." },
  { type: "row_updated", label: "A row changes", hint: "In a database you choose." },
  {
    type: "watch",
    label: "Something changes",
    hint: "Watches pages, databases or teamspaces and reaches out when a change matters.",
  },
  {
    type: "webhook",
    label: "A webhook is called",
    hint: "From another tool, with a private web address.",
  },
];

export type AgentDraftState = {
  name: string;
  description: string;
  icon: string | null;
  instructions: string;
  model: string | null;
  config: AgentConfig;
  triggers: AgentTrigger[];
  visibility: "workspace" | "private";
  enabled: boolean;
};

export const blankConfig = (): AgentConfig => ({
  toolsets: ["search", "read"],
  access: { scope: "creator", pageIds: [], teamspaceIds: [] },
  subAgentIds: [],
  connectionIds: [],
  skillIds: [],
  maxSteps: 25,
  starters: [],
});

export const blankAgent = (): AgentDraftState => ({
  name: "",
  description: "",
  icon: null,
  instructions: "",
  model: null,
  config: blankConfig(),
  triggers: [],
  visibility: "workspace",
  enabled: true,
});

export const newTriggerId = () =>
  Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

/** Whether the browser knows this time zone: what the server will accept in a schedule. */
export const isTimeZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** The most triggers, sub-agents and tools an agent may have; the server refuses more. */
export const AGENT_LIMITS = { triggers: 8, subAgents: 8, connections: 12 } as const;

/** Where in the editor a problem is shown: the id of the section (or "name" for the title). */
export type DraftProblem = {
  section: "name" | "s-triggers" | "s-access" | "s-connections" | "s-agents";
  message: string;
};

/**
 * What would stop an agent saving, found as it is edited rather than when Save is pressed. The
 * wording is what the person sees under the part of the form it is about.
 */
export function validateAgentDraft(draft: AgentDraftState): DraftProblem[] {
  const problems: DraftProblem[] = [];
  if (!draft.name.trim()) problems.push({ section: "name", message: "Give the agent a name." });
  const access = draft.config.access;
  if (access.scope === "selected" && !access.pageIds.length && !access.teamspaceIds.length)
    problems.push({
      section: "s-access",
      message: "Choose at least one page or teamspace, or let it use everything it can reach.",
    });
  const triggers = draft.triggers;
  if (triggers.some((t) => "databaseId" in t && !t.databaseId))
    problems.push({
      section: "s-triggers",
      message: "Choose a database for the trigger that watches rows, or remove it.",
    });
  else if (
    triggers.some(
      (t) =>
        t.type === "watch" &&
        !t.targets.pageIds.length &&
        !t.targets.databaseIds.length &&
        !t.targets.teamspaceIds.length,
    )
  )
    problems.push({
      section: "s-triggers",
      message:
        "Choose a page, database or teamspace for the trigger that watches for changes, or remove it.",
    });
  else if (
    triggers.some(
      (t) =>
        (t.type === "schedule" || t.type === "watch") &&
        t.timezone?.trim() &&
        !isTimeZone(t.timezone.trim()),
    )
  )
    problems.push({
      section: "s-triggers",
      message: "One of the schedules has a time zone we don’t recognise. Pick one from the list.",
    });
  else if (triggers.length > AGENT_LIMITS.triggers)
    problems.push({
      section: "s-triggers",
      message: `An agent can have up to ${AGENT_LIMITS.triggers} triggers.`,
    });
  if (draft.config.subAgentIds.length > AGENT_LIMITS.subAgents)
    problems.push({
      section: "s-agents",
      message: `An agent can call up to ${AGENT_LIMITS.subAgents} other agents.`,
    });
  if (draft.config.connectionIds.length > AGENT_LIMITS.connections)
    problems.push({
      section: "s-connections",
      message: `An agent can use up to ${AGENT_LIMITS.connections} connected tools.`,
    });
  return problems;
}

export const STATUS_LABEL: Record<string, string> = {
  running: "Running",
  done: "Done",
  error: "Failed",
  cancelled: "Skipped",
  budget: "Over budget",
};

export const triggerLabel = (trigger: string): string =>
  ({
    chat: "Chat",
    embed: "Asked on a page",
    manual: "Run now",
    schedule: "Schedule",
    event: "Event",
    webhook: "Webhook",
    mention: "Mention",
    message: "Message",
    subagent: "Called by an agent",
    api: "API",
  })[trigger] ?? trigger;

/** What a run was, in words: "Message from Triage bot", "Check-in · nothing to do". */
export function runTitle(run: {
  trigger: string;
  summary: string | null;
  by: { name: string | null } | null;
}): string {
  if (run.summary) return run.summary;
  if (run.trigger === "chat" || run.trigger === "embed")
    return run.by?.name ? `Asked by ${run.by.name}` : "Asked";
  if (run.trigger === "manual") return run.by?.name ? `Run now by ${run.by.name}` : "Run now";
  if (run.trigger === "mention") return "Mentioned in a comment";
  if (run.trigger === "event") return "Workspace event";
  if (run.trigger === "webhook") return "Webhook";
  if (run.trigger === "schedule") return "Scheduled run";
  if (run.trigger === "message") return "Message from another agent";
  return triggerLabel(run.trigger);
}

export const formatUsd = (micros: number): string => {
  const usd = micros / 1_000_000;
  if (usd === 0) return "$0";
  if (usd < 0.01) return "<$0.01";
  return `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
};
