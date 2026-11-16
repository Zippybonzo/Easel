import type { AiCaps, AiModelRef, AiUsageKind, WorkspaceAiSettings } from "@/ai/types";
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

/**
 * One row per workspace that has ever had AI configured. The grant columns (`enabled`,
 * `models_json`, `monthly_budget_micros`, `caps_json`) belong to platform admins; `settings_json`
 * belongs to the workspace's own admins. One row so a request resolves both with one cached read.
 */
export const workspaceAi = sqliteTable("workspace_ai", {
  workspaceId: text("workspace_id").primaryKey(),
  enabled: bool("enabled").notNull().default(0),
  modelsJson: json<AiModelRef[]>("models_json").notNull(),
  monthlyBudgetMicros: integer("monthly_budget_micros"),
  capsJson: json<Partial<AiCaps>>("caps_json").notNull(),
  settingsJson: json<Partial<WorkspaceAiSettings>>("settings_json").notNull(),
  grantedBy: text("granted_by"),
  grantedAt: text("granted_at"),
  updatedBy: text("updated_by"),
  ...timestamps,
});

/**
 * Metering. One upsert per AI call, so a busy day is still a handful of rows per person.
 * `user_id` and `agent_id` are '' rather than NULL so they can sit in the primary key.
 */
export const aiUsageDaily = sqliteTable(
  "ai_usage_daily",
  {
    workspaceId: text("workspace_id").notNull(),
    day: text("day").notNull(),
    kind: text("kind").$type<AiUsageKind>().notNull(),
    model: text("model").notNull(),
    userId: text("user_id").notNull().default(""),
    agentId: text("agent_id").notNull().default(""),
    requests: integer("requests").notNull().default(0),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    cachedTokens: integer("cached_tokens").notNull().default(0),
    costMicros: integer("cost_micros").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.day, t.kind, t.model, t.userId, t.agentId] }),
    index("ai_usage_day_idx").on(t.day),
  ],
);

export type AiThreadKind = "chat" | "agent" | "embed" | "research" | "api";

/** A conversation with Easel Agent or a custom agent. */
export const aiThreads = sqliteTable(
  "ai_threads",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    agentId: text("agent_id"),
    kind: text("kind").$type<AiThreadKind>().notNull().default("chat"),
    title: text("title").notNull().default(""),
    /** The page the conversation started on, if any. */
    pageId: text("page_id"),
    model: text("model"),
    archived: bool("archived").notNull().default(0),
    /** Agent messages the person has not read yet (0027). */
    unread: integer("unread").notNull().default(0),
    lastMessageAt: text("last_message_at").notNull(),
    ...timestamps,
  },
  (t) => [
    index("ai_threads_user_idx").on(t.workspaceId, t.userId, t.archived, t.lastMessageAt),
    index("ai_threads_agent_idx").on(t.agentId, t.lastMessageAt),
    index("ai_threads_unread_idx").on(t.workspaceId, t.userId).where(sql`unread > 0`),
    index("ai_threads_agent_user_idx")
      .on(t.agentId, t.userId, t.kind)
      .where(sql`agent_id IS NOT NULL`),
  ],
);

/** One row per turn: what the person sent, or everything the agent did in reply. */
export const aiMessages = sqliteTable(
  "ai_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    role: text("role").$type<"user" | "assistant">().notNull(),
    /** Display parts (text, tool steps, citations, artifacts, suggestions). */
    partsJson: json<unknown[]>("parts_json").notNull(),
    /** The provider-format messages of this turn, replayed as context on the next one. */
    contextJson: json<unknown[]>("context_json"),
    model: text("model"),
    runId: text("run_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("ai_messages_thread_idx").on(t.threadId, t.id)],
);

export type AiRunTrigger =
  | "chat"
  | "schedule"
  | "event"
  | "webhook"
  | "api"
  | "mention"
  | "embed"
  | "subagent"
  /** Another agent sent this one a message. */
  | "message"
  | "manual";
export type AiRunStatus = "running" | "done" | "error" | "cancelled" | "budget";

/** One agent run: a chat turn, a scheduled run, a sub-agent call. What the credits view reads. */
export const aiRuns = sqliteTable(
  "ai_runs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    threadId: text("thread_id"),
    agentId: text("agent_id"),
    userId: text("user_id"),
    parentRunId: text("parent_run_id"),
    trigger: text("trigger").$type<AiRunTrigger>().notNull(),
    status: text("status").$type<AiRunStatus>().notNull().default("running"),
    model: text("model").notNull(),
    steps: integer("steps").notNull().default(0),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    costMicros: integer("cost_micros").notNull().default(0),
    summary: text("summary"),
    error: text("error"),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (t) => [
    index("ai_runs_ws_idx").on(t.workspaceId, t.startedAt),
    index("ai_runs_agent_idx").on(t.agentId, t.startedAt),
  ],
);

export type AiActionKind = "write" | "external";

/** What AI changed, and what it sent outside the workspace. Reads are not logged. */
export const aiActions = sqliteTable(
  "ai_actions",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    runId: text("run_id"),
    userId: text("user_id"),
    agentId: text("agent_id"),
    tool: text("tool").notNull(),
    kind: text("kind").$type<AiActionKind>().notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    summary: text("summary").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("ai_actions_ws_idx").on(t.workspaceId, t.createdAt),
    index("ai_actions_run_idx").on(t.runId),
    // The daily retention sweep deletes by age across every workspace.
    index("ai_actions_created_idx").on(t.createdAt),
  ],
);

/** The built-in tool groups an agent can be given. */
export const AGENT_TOOLSETS = [
  "search",
  "read",
  "write_pages",
  "write_databases",
  "web",
  "images",
  "notify",
  /** Message other agents, and start or continue a conversation with a person. */
  "messages",
] as const;
export type AgentToolset = (typeof AGENT_TOOLSETS)[number];

export type AgentTrigger =
  | {
      id: string;
      type: "schedule";
      every: "hour" | "day" | "weekday" | "week" | "month";
      hour?: number;
      weekday?: number;
      day?: number;
      timezone?: string;
      prompt?: string;
      /** A check-in: look at what the agent is responsible for and act only if something needs it. */
      checkIn?: boolean;
    }
  | {
      id: string;
      type: "page_created" | "page_updated";
      teamspaceId?: string | null;
      parentPageId?: string | null;
      prompt?: string;
    }
  | { id: string; type: "row_created" | "row_updated"; databaseId: string; prompt?: string }
  | { id: string; type: "comment_mention"; prompt?: string }
  | { id: string; type: "webhook"; prompt?: string }
  | {
      id: string;
      type: "watch";
      /** What to watch: pages (and everything under them), databases (their rows) and teamspaces. */
      targets: { pageIds: string[]; databaseIds: string[]; teamspaceIds: string[] };
      /**
       * "soon" looks once things have been quiet for a few minutes; "hourly" and "daily" gather
       * everything since the last look into one digest on the hourly cron.
       */
      cadence: "soon" | "hourly" | "daily";
      /** What the person wants to hear about, in their words. Empty follows the agent’s instructions. */
      what?: string;
      /** Daily digests: the hour (0-23) and time zone they arrive at. */
      hour?: number;
      timezone?: string;
    };

/** How an agent's chats and background runs are kept: a thread each, or one continuing thread per person. */
export type AgentConversation = "threads" | "continuous";

/** Whether an agent keeps one conversation per person: the default, unless set to "threads". */
export const keepsOneConversation = (config: { conversation?: AgentConversation }): boolean =>
  config.conversation !== "threads";
/** Where a reply to an @mention in a comment goes. "auto" lets the agent choose per mention. */
export type AgentMentionReply = "thread" | "private" | "auto" | "off";

export type AgentConfig = {
  toolsets: AgentToolset[];
  /** Where the agent may read and write. "creator" follows everything its creator can reach. */
  access: {
    scope: "creator" | "selected";
    pageIds: string[];
    teamspaceIds: string[];
  };
  subAgentIds: string[];
  connectionIds: string[];
  skillIds: string[];
  maxSteps: number;
  /** Conversation starters shown where the agent is embedded. */
  starters: string[];
  /**
   * "continuous" (the default, also when unset): one conversation per person, like messaging
   * someone, which chats and everything the agent does in the background add to, so it
   * remembers what it did last time. "threads": every new chat, and every background firing,
   * is a conversation of its own.
   */
  conversation?: AgentConversation;
  /** What to do when someone @-mentions the agent in a comment. Defaults to "auto". */
  mentionReply?: AgentMentionReply;
  /** Most background runs (schedule, events, webhook) per day. Defaults to 24. */
  dailyRunCap?: number;
  /** People the agent may send in-app notifications to. Empty means only its creator. */
  notifyUserIds?: string[];
  /**
   * Who `message_person` may reach. Defaults to the creator only. "involved" adds the people
   * behind the change a watch told the agent about (who made it, the row’s assignees, the
   * page’s creator), as long as they can open the page.
   */
  mayMessage?: "creator" | "talked" | "anyone" | "involved";
  /** "watch": a personal watcher Easel Agent made for someone (shown under Watching, not in the gallery). */
  origin?: "watch";
  /**
   * When each watch trigger last looked, by trigger id (ISO time). Written by the run, never by
   * the editor, so what an agent has already been told survives a save.
   */
  watched?: Record<string, string>;
  /** Daily caps for what the agent does on its own. Each has a default (see agents/messaging.ts). */
  messageLimits?: {
    runsFromMessages?: number;
    messagesToPeople?: number;
    messagesPerPerson?: number;
    checkIns?: number;
  };
};

export const aiAgents = sqliteTable(
  "ai_agents",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    icon: text("icon"),
    instructions: text("instructions").notNull().default(""),
    /** Null follows the workspace's default for custom agents. */
    model: text("model"),
    configJson: json<AgentConfig>("config_json").notNull(),
    triggersJson: json<AgentTrigger[]>("triggers_json").notNull(),
    visibility: text("visibility").$type<"workspace" | "private">().notNull().default("workspace"),
    enabled: bool("enabled").notNull().default(1),
    /** Next scheduled run, kept so the hourly cron finds due agents with one indexed read. */
    nextRunAt: text("next_run_at"),
    webhookTokenHash: text("webhook_token_hash"),
    createdBy: text("created_by").notNull(),
    archived: bool("archived").notNull().default(0),
    lastRunAt: text("last_run_at"),
    ...timestamps,
  },
  (t) => [
    index("ai_agents_ws_idx").on(t.workspaceId, t.archived),
    index("ai_agents_due_idx").on(t.nextRunAt).where(sql`next_run_at IS NOT NULL`),
    index("ai_agents_hook_idx").on(t.webhookTokenHash).where(sql`webhook_token_hash IS NOT NULL`),
  ],
);

/** A reusable instruction set the agent loads on demand ("that thing you always ask for"). */
export const aiSkills = sqliteTable(
  "ai_skills",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    ownerId: text("owner_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    instructions: text("instructions").notNull(),
    icon: text("icon"),
    /** Shared with the whole workspace rather than only its owner. */
    shared: bool("shared").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index("ai_skills_ws_idx").on(t.workspaceId, t.shared),
    index("ai_skills_owner_idx").on(t.ownerId),
  ],
);

export type AiConnectionKind = "mcp" | "http";

export type AiConnectionTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Tools that only read can run without the write permission. */
  readOnly?: boolean;
};

export type AiConnectionConfig = {
  /** Header the secret is sent in. Defaults to "Authorization: Bearer <secret>". */
  authHeader?: string;
  authScheme?: "bearer" | "raw";
  /** For kind "http": the single tool this endpoint implements. */
  tool?: AiConnectionTool & { method: "GET" | "POST" };
  /** Tool names switched off by an admin. */
  disabledTools?: string[];
  /** "••••1a2b": which credential is saved, without it. */
  secretHint?: string;
};

/** A tool connection: a remote MCP server, or one HTTP endpoint exposed as a tool. */
export const aiConnections = sqliteTable(
  "ai_connections",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    /** Null is a workspace connection; otherwise it is private to this person. */
    ownerId: text("owner_id"),
    kind: text("kind").$type<AiConnectionKind>().notNull(),
    preset: text("preset"),
    name: text("name").notNull(),
    url: text("url").notNull(),
    /** AES-GCM sealed (see src/server/ai/secrets.ts). Never returned by the API. */
    secretEnc: text("secret_enc"),
    configJson: json<AiConnectionConfig>("config_json").notNull(),
    toolsJson: json<AiConnectionTool[]>("tools_json").notNull(),
    status: text("status").$type<"ok" | "error" | "unchecked">().notNull().default("unchecked"),
    statusDetail: text("status_detail"),
    lastCheckedAt: text("last_checked_at"),
    enabled: bool("enabled").notNull().default(1),
    createdBy: text("created_by").notNull(),
    ...timestamps,
  },
  (t) => [index("ai_connections_ws_idx").on(t.workspaceId)],
);

/**
 * What each row's AI properties were last filled from. A row goes back to a model only when
 * this hash of its content changes, so repeated triggers for the same edit cost one read.
 */
export const aiAutofillState = sqliteTable(
  "ai_autofill_state",
  {
    pageId: text("page_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    databaseId: text("database_id").notNull(),
    hash: text("hash").notNull(),
    filledAt: text("filled_at").notNull(),
  },
  (t) => [index("ai_autofill_state_db_idx").on(t.databaseId)],
);

/** A person muting a custom agent: it stops starting conversations with them. */
export const aiAgentMutes = sqliteTable(
  "ai_agent_mutes",
  {
    userId: text("user_id").notNull(),
    agentId: text("agent_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.agentId] }),
    index("ai_agent_mutes_agent_idx").on(t.agentId),
  ],
);
