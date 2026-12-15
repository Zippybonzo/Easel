export type Job =
  | { type: "index_page"; pageId: string; force?: boolean }
  | {
      type: "sync_file_refs";
      pageId: string;
      claims: { userId: string; fileIds: string[] }[];
    }
  | {
      type: "maybe_version";
      pageId: string;
      reason?: "interval" | "manual";
      actorId?: string | null;
    }
  | {
      type: "recompute";
      databaseId: string;
      pageIds: string[];
      propertyIds?: string[];
      depth?: number;
    }
  | { type: "process_file"; fileId: string }
  | { type: "fetch_bookmark_og"; pageId: string; blockId: string; url: string }
  | {
      type: "notify";
      userId: string;
      kind: string;
      payload: Record<string, unknown>;
      workspaceId?: string | null;
      pageId?: string | null;
      actorId?: string | null;
    }
  | {
      type: "notify_form_submission";
      formViewId: string;
      pageId: string;
      submittedBy?: string | null;
    }
  | { type: "discord_dm"; userId: string; content: string }
  | { type: "materialise_shares"; pageId: string }
  | { type: "import_step"; importJobId: string; step: number }
  | {
      type: "export_build";
      exportId: string;
      userId: string;
      workspaceId?: string;
      scope: "page" | "database" | "workspace";
      targetId?: string;
      format?: string;
    }
  | { type: "gc_files" }
  | { type: "gc_r2"; prefix: "avatars/" | "ws/"; cursor?: string }
  | { type: "sync_workspace"; workspaceId: string }
  | { type: "usage_rollup"; day: string }
  | { type: "purge_workspace"; workspaceId: string }
  | { type: "repeat_templates" }
  | { type: "archive_subtree"; pageId: string; archived: boolean; actorId?: string | null }
  | { type: "reindex_database"; databaseId: string }
  | { type: "rewrite_external_images"; pageId: string; urls: string[] }
  | {
      type: "automation";
      databaseId: string;
      event: "page_added" | "property_edited" | "schedule";
      pageId?: string | null;
      propertyIds?: string[];
      automationId?: string;
      actorId?: string | null;
      depth?: number;
      signature?: string;
    }
  | {
      type: "webhook_deliver";
      webhookId: string;
      workspaceId: string;
      event: import("../db/schema").WebhookEvent;
      deliveryId: string;
      occurredAt: string;
      data: Record<string, unknown>;
    }
  | { type: "data_operation"; runId: string; databaseId: string }
  | { type: "mail_sync"; accountId: string }
  | { type: "mail_autolabel"; threadId: string; force?: boolean }
  | { type: "mail_mirror"; threadId: string; force?: boolean }
  | { type: "mail_send_scheduled"; draftId: string; sendAt: string }
  | { type: "mail_rows_backfill"; userId: string; force?: boolean }
  | { type: "mail_rethread"; userId: string; offset: number }
  | { type: "mail_backfill"; accountId: string; pageToken: string | null }
  | {
      type: "agent_run";
      agentId: string;
      workspaceId: string;
      /** "watch": a "soon" watch whose edits have gone quiet (see ai/agents/watch.ts). */
      source: "schedule" | "event" | "webhook" | "mention" | "manual" | "message" | "watch";
      /** Identifies this run: a retried or duplicated message with the same key runs once. */
      runKey: string;
      triggerId?: string;
      /** Schedule runs: the `next_run_at` that made the agent due. */
      scheduledFor?: string;
      event?: import("../ai/agents/events").AgentEventData;
      /** Webhook runs: the request body, as text, already size-capped. */
      payload?: string;
      /** Manual and mention runs: who asked (the run acts as them). */
      userId?: string | null;
      /**
       * Mention runs: the agent was named by an @mention (not just by its name written in the
       * text), so if it cannot answer the person is told why instead of getting silence.
       */
      explicit?: boolean;
      prompt?: string;
      /** Manual runs: the browser's IANA time zone, so "today" means the person's today. */
      timeZone?: string;
      /** Message runs: who sent it, the text (data), and how far along the chain of messages this is. */
      from?: { agentId: string; name: string; runId: string | null };
      message?: string;
      hops?: number;
      /** Agents that have already run in this chain of messages, oldest first. */
      chain?: string[];
      originRunId?: string | null;
      /** How many times the job has been put back because the agent was busy. */
      attempt?: number;
      /**
       * Set on a job put back for later: it carries the key of the message it came from, so the
       * consumer's duplicate check would otherwise swallow it. The run's own claims still apply.
       */
      force?: boolean;
    }
  | {
      /** Easel Agent was mentioned in a comment: it answers as the commenter. */
      type: "easel_mention";
      workspaceId: string;
      pageId: string;
      commentId: string;
      /** The commenter, whom the run acts as. */
      userId: string;
      explicit: boolean;
      /** Identifies this mention: a retried or duplicated message with the same key runs once. */
      runKey: string;
      attempt?: number;
      force?: boolean;
    }
  | {
      /** An agent was asked something in an Easel Chat room: it answers there, as the asker. */
      type: "chat_agent";
      workspaceId: string;
      roomId: string;
      messageId: string;
      /** "easel" or a custom agent's id. */
      agentId: string;
      /** Who asked; the run acts as them. */
      userId: string;
      runKey: string;
    }
  | {
      /** A chat automation with an AI reply matched a message: the bot answers it. */
      type: "chat_automation";
      workspaceId: string;
      roomId: string;
      messageId: string;
      automationId: string;
      /** Whose message it was; the reply is written as them, to them. */
      userId: string;
      keyword: string;
      runKey: string;
    }
  | {
      /**
       * Another agent asked by a reply whose conversation object parked to sleep while it works
       * (see `ToolContext.canPark`): runs here, then wakes the object with the answer.
       */
      type: "agent_subcall";
      workspaceId: string;
      /** The conversation whose object parked; it resumes when every parked call is back. */
      conversationId: string;
      /** The tool call this answers. */
      callId: string;
      actor: import("../ai/agent/types").AgentActor;
      call: import("../ai/agents/run").SubAgentCall;
      thread: import("../ai/agents/thread").RunThreadHandle;
    }
  | import("../bases/automations/dispatch").BaseAutomationJob
  | import("../bases/automations/dispatch").BaseSyncJob
  | import("../bases/formula-store").BaseFormulasJob
  | import("../ai/autofill").AutofillJob
  | import("../ai/describe-records-job").DescribeRowsJob;

export type JobType = Job["type"];

export const dedupKey = (job: Job): string | null => {
  switch (job.type) {
    case "index_page":
      return `index:${job.pageId}`;
    case "maybe_version":
      return `version:${job.pageId}`;
    case "process_file":
      return `file:${job.fileId}`;
    case "materialise_shares":
      return `shares:${job.pageId}`;
    case "automation":
      return `automation:${job.databaseId}:${job.pageId ?? ""}:${job.event}:${job.automationId ?? ""}:${job.signature ?? ""}`;
    case "agent_run":
      return `agent_run:${job.runKey}`;
    case "easel_mention":
      return `easel_mention:${job.runKey}`;
    case "chat_agent":
      return `chat_agent:${job.runKey}`;
    case "chat_automation":
      return `chat_automation:${job.runKey}`;
    case "mail_sync":
      return `mail_sync:${job.accountId}`;
    case "mail_autolabel":
      return `mail_autolabel:${job.threadId}`;
    case "gc_files":
      return "gc_files";
    case "gc_r2":
      return `gc_r2:${job.prefix}:${job.cursor ?? ""}`;
    case "repeat_templates":
      return "repeat_templates";
    default:
      return null;
  }
};

export const dedupWindowMs = (job: Job): number => {
  switch (job.type) {
    case "index_page":
      return 2000;
    case "maybe_version":
      return 60_000;
    case "agent_run":
    case "easel_mention":
    case "chat_agent":
    case "chat_automation":
      return 120_000;
    case "mail_sync":
      return 20_000;
    default:
      return 5000;
  }
};
