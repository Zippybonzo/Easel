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
  | import("../bases/automations/dispatch").BaseAutomationJob
  | import("../bases/automations/dispatch").BaseSyncJob
  | import("../bases/formula-store").BaseFormulasJob;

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
    case "gc_files":
      return "gc_files";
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
    default:
      return 5000;
  }
};
