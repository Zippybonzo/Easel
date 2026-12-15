import { newId } from "@/lib/ids";
import { nowIso, plusMs } from "@/lib/time";
import { eq } from "drizzle-orm";
import { purgeWorkspaceStep } from "../admin/purge";
import { sendDiscordDm, sendDiscordWebhook, workspaceWebhookUrl } from "../auth/discord";
import { edgePutJson } from "../cache/edge";
import { env } from "../cf";
import { all, db, first, raw, run } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { createNotification } from "../db/queries/notifications";
import { archiveSubtree } from "../db/queries/pages";
import { recomputeDatabase, recomputeRows } from "../db/queries/recompute";
import { createVersion, lastVersionAt } from "../db/queries/versions";
import { files, importJobs, pageBlockIndex, pageDocuments, pages } from "../db/schema";
import {
  deleteFile,
  expiredExports,
  sessionUserById,
  syncClaimedFileRefs,
  unreferencedFiles,
  workspaceKeyPrefix,
} from "../files";
import { processFile } from "../files/variants";
import { handleWebhookJob } from "../integrations/webhooks";
import { type DigestItem, queueDiscordDm, readDigest, sendScheduledDm } from "../notifications/dm";
import { prepareDeferredNotify } from "../notifications/people";
import { materialiseShares } from "../permissions/materialise";
import { filterVisiblePageIds, resolvePagePermission } from "../permissions/resolve";
import { indexPage } from "../search";
import { roleAtLeast } from "../tenancy/membership";
import { syncWorkspaceMembers } from "../tenancy/sync";
import { rollupUsage } from "../tenancy/usage";
import { activeMemberIds, getMembership, getWorkspaceById, isUsable } from "../tenancy/workspaces";
import { enqueue } from "./producer";
import type { Job } from "./types";

const EMBED_TIMEOUT = 8000;

export async function handleJob(job: Job): Promise<void> {
  switch (job.type) {
    case "index_page": {
      await indexPage(job.pageId);
      // A page's body changed: if it is a row with automatic AI properties, refill it later.
      const { noteRowChanged } = await import("../ai/autofill");
      await noteRowChanged(job.pageId);
      // Costs a cached Map read unless some agent listens for page changes.
      const { agentEventFromPageText } = await import("../ai/agents/events");
      return agentEventFromPageText(job.pageId);
    }
    case "agent_run": {
      const { handleAgentRunJob } = await import("../ai/agents/jobs");
      return handleAgentRunJob(job);
    }
    case "agent_subcall": {
      const { handleSubcallJob } = await import("../ai/agents/subcall");
      return handleSubcallJob(job);
    }
    case "easel_mention": {
      const { handleEaselMentionJob } = await import("../ai/agents/mention-run");
      return handleEaselMentionJob(job);
    }
    case "chat_agent": {
      const { handleChatAgentJob } = await import("../chat/agents");
      return handleChatAgentJob(job);
    }
    case "chat_automation": {
      const { handleChatAutomationJob } = await import("../chat/automations");
      return handleChatAutomationJob(job);
    }
    case "sync_file_refs":
      return handleSyncFileRefs(job);
    case "maybe_version":
      return handleMaybeVersion(job);
    case "recompute":
      return void (await recomputeRows(job.databaseId, job.pageIds, {
        propertyIds: job.propertyIds,
        depth: job.depth,
      }));
    case "reindex_database":
      return void (await recomputeDatabase(job.databaseId));
    case "process_file":
      return processFile(job.fileId);
    case "fetch_bookmark_og":
      return handleBookmark(job);
    case "notify":
      return handleNotify(job);
    case "discord_dm":
      return void (await sendScheduledDm(job.userId, job.content));
    case "notify_form_submission":
      return handleFormSubmission(job);
    case "materialise_shares":
      return handleMaterialiseShares(job);
    case "archive_subtree":
      return void (await archiveSubtree(job.pageId, job.archived, job.actorId ?? null));
    case "sync_workspace": {
      const ws = await getWorkspaceById(job.workspaceId);
      if (ws) await syncWorkspaceMembers(ws);
      return;
    }
    case "usage_rollup":
      await rollupUsage(job.day);
      return;
    case "purge_workspace":
      if (!(await purgeWorkspaceStep(job.workspaceId)))
        await enqueue({ type: "purge_workspace", workspaceId: job.workspaceId });
      return;
    case "gc_files":
      return handleGcFiles();
    case "gc_r2":
      return handleGcR2(job);
    case "webhook_deliver":
      return handleWebhookJob(job);
    case "repeat_templates":
      return handleRepeatTemplates();
    case "import_step":
      return handleImportStep(job);
    case "export_build":
      return handleExportBuild(job);
    case "rewrite_external_images":
      return handleRewriteImages(job);
    case "automation": {
      const { handleAutomationJob } = await import("../automations/run");
      return handleAutomationJob(job);
    }
    case "data_operation": {
      const { handleDataOperationJob } = await import("../data-ops/execute");
      return handleDataOperationJob(job);
    }
    case "base_automation": {
      const { handleBaseAutomationJob } = await import("../bases/automations/run");
      return handleBaseAutomationJob(job);
    }
    case "base_formulas": {
      const { handleBaseFormulasJob } = await import("../bases/formula-store");
      return handleBaseFormulasJob(job);
    }
    case "base_sync": {
      const { handleBaseSyncJob } = await import("../bases/connectors/sync");
      return handleBaseSyncJob(job);
    }
    case "ai_autofill": {
      const { handleAutofillJob } = await import("../ai/autofill");
      return handleAutofillJob(job);
    }
    case "ai_describe_rows": {
      const { handleDescribeRowsJob } = await import("../ai/describe-records-job");
      return handleDescribeRowsJob(job);
    }
    case "mail_sync": {
      const account = await db().query.mailAccounts.findFirst({
        where: (a, { eq: is }) => is(a.id, job.accountId),
      });
      if (!account) return;
      const { syncAccount } = await import("../mail/sync");
      return void (await syncAccount(account));
    }
    case "mail_send_scheduled": {
      const { runScheduledSend } = await import("../mail/schedule");
      return runScheduledSend(job.draftId, job.sendAt);
    }
    case "mail_mirror": {
      const { mirrorThread } = await import("../mail/database");
      return mirrorThread(job.threadId);
    }
    case "mail_rows_backfill": {
      const { backfillRows } = await import("../mail/database");
      return backfillRows(job.userId);
    }
    case "mail_backfill": {
      const { backfillAccount } = await import("../mail/sync");
      return backfillAccount(job.accountId, job.pageToken);
    }
    case "mail_rethread": {
      const { rethreadMail } = await import("../mail/database");
      return rethreadMail(job.userId, job.offset);
    }
    case "mail_autolabel": {
      const { autolabelThread } = await import("../mail/ai");
      return void (await autolabelThread(job.threadId, job.force));
    }
    default:
      return;
  }
}

async function handleSyncFileRefs(job: Extract<Job, { type: "sync_file_refs" }>): Promise<void> {
  const doc = await db().query.pageDocuments.findFirst({
    where: eq(pageDocuments.pageId, job.pageId),
  });
  if (!doc) return;
  await syncClaimedFileRefs(job.pageId, (doc.snapshotJson ?? []) as unknown[], job.claims);
}

async function handleMaybeVersion(job: Extract<Job, { type: "maybe_version" }>): Promise<void> {
  const last = await lastVersionAt(job.pageId);
  const elapsed = last ? Date.now() - new Date(last).getTime() : Number.POSITIVE_INFINITY;
  if (job.reason === "manual" || elapsed > 10 * 60 * 1000)
    await createVersion({
      pageId: job.pageId,
      actorId: job.actorId ?? null,
      reason: job.reason ?? "interval",
    });
}

async function handleMaterialiseShares(
  job: Extract<Job, { type: "materialise_shares" }>,
): Promise<void> {
  const { pending } = await materialiseShares(job.pageId);
  for (const child of pending.slice(0, 200))
    await enqueue({ type: "materialise_shares", pageId: child });
}

const plainText = (text: string) => text.replace(/[*_`~|>\\\r\n]+/g, " ").trim();

async function pageWorkspaceId(pageId: string | null | undefined): Promise<string | null> {
  if (!pageId) return null;
  const row = await first<{ workspace_id: string | null }>(
    "SELECT workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  return row?.workspace_id ?? null;
}

async function workspaceIsActive(workspaceId: string): Promise<boolean> {
  const ws = await getWorkspaceById(workspaceId);
  return !!ws && isUsable(ws);
}

async function handleNotify(queued: Extract<Job, { type: "notify" }>): Promise<void> {
  if (queued.kind === "__flush") return flushDigest(queued.userId);
  const ready = await prepareDeferredNotify(queued);
  if (!ready) return;
  if (ready.repeatKey && !(await dedupeOk(ready.repeatKey, ready.repeatWindowMs ?? 0))) return;
  const job = ready.job;
  const pageWorkspace = await pageWorkspaceId(job.pageId);
  if (job.workspaceId && pageWorkspace && pageWorkspace !== job.workspaceId) return;
  const workspaceId = job.workspaceId ?? pageWorkspace;
  if (!workspaceId || !(await workspaceIsActive(workspaceId))) return;

  await createNotification({
    userId: job.userId,
    workspaceId,
    kind: job.kind,
    payload: job.payload,
    pageId: job.pageId,
    actorId: job.actorId,
  });

  await queueDiscordDm({
    userId: job.userId,
    workspaceId,
    kind: job.kind,
    pageId: job.pageId,
    // One row's assignment names only its property; the DM already says what and where.
    snippet: soleAssignment(job) ? "" : String(job.payload.snippet ?? ""),
  });
}

const soleAssignment = (job: Extract<Job, { type: "notify" }>) =>
  job.kind === "assigned" && !(Array.isArray(job.payload.rowIds) && job.payload.rowIds.length > 1);

function labelFor(kind: string): string {
  const labels: Record<string, string> = {
    mention: "You were mentioned",
    comment_reply: "New reply",
    assigned: "You were assigned",
    page_shared: "A page was shared with you",
    access_request: "Access requested",
    access_granted: "Access granted",
    form_submission: "New form response",
    date_reminder: "Reminder",
    teamspace_invite: "Teamspace invite",
    export_ready: "Export ready",
    verification_expired: "Verification expired",
  };
  return labels[kind] ?? kind;
}

export async function renderDigest(
  viewer: NonNullable<Awaited<ReturnType<typeof sessionUserById>>>,
  items: DigestItem[],
): Promise<string | null> {
  const names = new Map<string, string>();
  for (const workspaceId of new Set(items.map((item) => item.workspaceId))) {
    const ws = await getWorkspaceById(workspaceId);
    if (ws && isUsable(ws) && (await getMembership(workspaceId, viewer.id))?.status === "active")
      names.set(workspaceId, plainText(ws.name) || "Workspace");
  }
  const pageIds = [
    ...new Set(
      items
        .filter((item) => names.has(item.workspaceId))
        .map((item) => item.pageId)
        .filter((id): id is string => !!id),
    ),
  ];
  const visible = await filterVisiblePageIds(viewer, pageIds);
  const titles = new Map<string, { title: string; workspaceId: string | null }>();
  for (const slice of chunked([...visible]))
    for (const row of await all<{ id: string; title: string; workspace_id: string | null }>(
      `SELECT id, title, workspace_id FROM pages WHERE id IN (${placeholders(slice)})`,
      slice,
    ))
      titles.set(row.id, { title: row.title, workspaceId: row.workspace_id });

  const lines = new Map<string, string[]>();
  for (const item of items) {
    if (!names.has(item.workspaceId)) continue;
    const page = item.pageId ? titles.get(item.pageId) : null;
    if (item.pageId && page?.workspaceId !== item.workspaceId) continue;
    const line = `**${labelFor(item.kind)}**${page ? ` in ${plainText(page.title) || "Untitled"}` : ""}${
      item.snippet ? `: ${item.snippet}` : ""
    }${item.pageId ? ` — ${env().APP_URL}/${item.pageId}` : ""}`;
    lines.set(item.workspaceId, [...(lines.get(item.workspaceId) ?? []), line]);
  }
  if (!lines.size) return null;
  return [...lines]
    .map(([workspaceId, list]) => `__${names.get(workspaceId)}__\n${list.join("\n")}`)
    .join("\n\n")
    .slice(0, 1900);
}

export async function flushDigest(userId: string): Promise<void> {
  const key = `digest:${userId}`;
  const items = readDigest(await env().CACHE.get(key, "json"));
  if (!items.length) return;
  await env().CACHE.delete(key);
  const viewer = await sessionUserById(userId);
  if (!viewer) return;
  const message = await renderDigest(viewer, items);
  if (message) await sendDiscordDm(viewer.discordId, message);
}

async function handleFormSubmission(
  job: Extract<Job, { type: "notify_form_submission" }>,
): Promise<void> {
  const form = await first<{ settings_json: string; database_id: string; name: string }>(
    `SELECT f.settings_json, v.database_id, v.name FROM forms f JOIN views v ON v.id = f.view_id WHERE f.view_id = ?`,
    [job.formViewId],
  );
  if (!form) return;
  const settings = JSON.parse(form.settings_json) as {
    notifyInApp?: boolean;
    notifyDiscord?: boolean;
    title?: string;
  };
  const page = await first<{ title: string; workspace_id: string | null }>(
    "SELECT title, workspace_id FROM pages WHERE id = ?",
    [job.pageId],
  );
  const ws = page?.workspace_id ? await getWorkspaceById(page.workspace_id) : null;
  if (!ws || ws.status !== "active") return;

  if (settings.notifyInApp) {
    const creator = await first<{ created_by: string | null }>(
      "SELECT created_by FROM views WHERE id = ?",
      [job.formViewId],
    );
    const creatorActive = creator?.created_by
      ? (await activeMemberIds(ws.id, [creator.created_by])).has(creator.created_by)
      : false;
    const targets = creatorActive
      ? [creator!.created_by!]
      : (
          await all<{ user_id: string }>(
            "SELECT user_id FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND role IN ('owner','admin')",
            [ws.id],
          )
        ).map((r) => r.user_id);
    for (const userId of targets)
      await createNotification({
        userId,
        workspaceId: ws.id,
        kind: "form_submission",
        pageId: job.pageId,
        actorId: job.submittedBy ?? null,
        payload: { formViewId: job.formViewId, title: settings.title ?? form.name },
      });
  }

  if (settings.notifyDiscord)
    await sendDiscordWebhook(
      workspaceWebhookUrl(ws),
      `**New response** to ${settings.title ?? form.name}: ${(page?.title ?? "Untitled").slice(0, 140)}`,
    );
}

async function handleBookmark(job: Extract<Job, { type: "fetch_bookmark_og" }>): Promise<void> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), EMBED_TIMEOUT);
    const res = await fetch(job.url, {
      signal: controller.signal,
      headers: { "user-agent": "EaselBot/1.0 (+bookmark preview)" },
      redirect: "follow",
    });
    clearTimeout(timer);
    if (!res.ok) return;
    const html = (await res.text()).slice(0, 200_000);
    const meta = (prop: string) =>
      html.match(
        new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i"),
      )?.[1] ??
      html.match(
        new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, "i"),
      )?.[1] ??
      null;
    const title = meta("og:title") ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? job.url;
    const description = meta("og:description") ?? meta("description") ?? "";
    const imageUrl = meta("og:image") ?? "";
    const favicon = new URL("/favicon.ico", job.url).toString();
    await edgePutJson(`og:${job.url}`, { title, description, imageUrl, favicon }, 86400);
    const { broadcastToPage } = await import("../durable-objects/client");
    await broadcastToPage(job.pageId, "bookmark_ready", {
      blockId: job.blockId,
      title,
      description,
      imageUrl,
      favicon,
    });
  } catch (e) {
    console.warn("bookmark fetch failed", job.url, e);
  }
}

async function handleGcFiles(): Promise<void> {
  const { orphanedReadyFiles } = await import("../files/gc");
  const ids = [
    ...new Set([
      ...(await unreferencedFiles()),
      ...(await expiredExports()),
      ...(await orphanedReadyFiles()),
    ]),
  ];
  for (const id of ids) await deleteFile(id);
}

// One page of the R2 orphan sweep; chains itself until the prefix is walked.
async function handleGcR2(job: Extract<Job, { type: "gc_r2" }>): Promise<void> {
  const { sweepObjects } = await import("../files/gc");
  const { next } = await sweepObjects(job.prefix, job.cursor);
  if (next) await enqueue({ type: "gc_r2", prefix: job.prefix, cursor: next });
}

async function handleRepeatTemplates(): Promise<void> {
  const viewRows = await all<{
    id: string;
    database_id: string;
    options_json: string | null;
    workspace_id: string;
  }>(
    `SELECT v.id, v.database_id, v.options_json, d.workspace_id
     FROM views v
     JOIN pages d ON d.id = v.database_id
     JOIN workspace w ON w.id = d.workspace_id
     WHERE v.options_json LIKE '%"repeat"%' AND d.archived = 0 AND w.status = 'active'`,
  );
  const { createRow } = await import("../db/queries/row-writes");
  const now = new Date();
  for (const view of viewRows) {
    try {
      const options = view.options_json ? JSON.parse(view.options_json) : {};
      const repeat = options.repeat;
      if (!repeat?.enabled || typeof repeat.templateId !== "string") continue;
      const last = repeat.lastRunAt ? new Date(repeat.lastRunAt) : null;
      if (!isDue(repeat, now, last)) continue;
      const template = await first<{ id: string }>(
        "SELECT id FROM pages WHERE id = ? AND database_id = ? AND workspace_id = ? AND archived = 0",
        [repeat.templateId, view.database_id, view.workspace_id],
      );
      if (!template) continue;
      await createRow({
        databaseId: view.database_id,
        actorId: "system",
        templateId: template.id,
      });
      await run(
        "UPDATE views SET options_json = json_set(options_json, '$.repeat.lastRunAt', ?) WHERE id = ?",
        [now.toISOString(), view.id],
      );
    } catch (error) {
      console.error("repeat template failed", view.id, error);
    }
  }
}

function isDue(
  repeat: { frequency: string; hour: number; weekday?: number; monthday?: number },
  now: Date,
  last: Date | null,
): boolean {
  if (now.getUTCHours() !== repeat.hour) return false;
  if (!last) return true;
  const sameDay = last.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
  if (sameDay) return false;
  if (repeat.frequency === "daily") return true;
  if (repeat.frequency === "weekly") return now.getUTCDay() === (repeat.weekday ?? 1);
  if (repeat.frequency === "monthly") return now.getUTCDate() === (repeat.monthday ?? 1);
  return false;
}

async function handleImportStep(job: Extract<Job, { type: "import_step" }>): Promise<void> {
  const { runImportStep } = await import("../import");
  await runImportStep(job.importJobId, job.step);
}

async function handleExportBuild(job: Extract<Job, { type: "export_build" }>): Promise<void> {
  const targetWorkspace = job.targetId ? await pageWorkspaceId(job.targetId) : null;
  const workspaceId = job.workspaceId ?? targetWorkspace;
  if (!workspaceId || (job.targetId && targetWorkspace !== workspaceId)) return;
  if (!(await workspaceIsActive(workspaceId))) return;
  const viewer = await sessionUserById(job.userId);
  const membership = viewer ? await getMembership(workspaceId, viewer.id) : null;
  if (!viewer || membership?.status !== "active") return;
  if (job.scope === "workspace") {
    if (!roleAtLeast(membership.role, "admin")) return;
  } else if (!job.targetId || (await resolvePagePermission(viewer, job.targetId)) === "none") {
    return;
  }
  if (await first("SELECT id FROM files WHERE id = ?", [job.exportId])) return;

  const { exportPageZip, exportWorkspaceZip } = await import("../export");
  const bytes =
    job.scope === "workspace"
      ? await exportWorkspaceZip(workspaceId, viewer)
      : await exportPageZip(job.targetId!, {
          withSubpages: true,
          format: (job.format as any) ?? "markdown",
          viewer,
        });
  const key = `${workspaceKeyPrefix(workspaceId)}exports/${job.exportId}.zip`;
  await env().FILES.put(key, bytes, { httpMetadata: { contentType: "application/zip" } });
  const now = nowIso();
  await db()
    .insert(files)
    .values({
      id: job.exportId,
      r2Key: key,
      name: `easel-export-${job.exportId}.zip`,
      mime: "application/zip",
      size: bytes.byteLength,
      sha256: "",
      uploadedBy: job.userId,
      status: "ready",
      workspaceId,
      kind: "export",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  await createNotification({
    userId: job.userId,
    workspaceId,
    kind: "export_ready",
    payload: { fileId: job.exportId, scope: job.scope },
  });
}

async function handleRewriteImages(
  job: Extract<Job, { type: "rewrite_external_images" }>,
): Promise<void> {
  const workspaceId = await pageWorkspaceId(job.pageId);
  if (!workspaceId || !(await workspaceIsActive(workspaceId))) return;
  const { uploadDirect } = await import("../files");
  const { sha256Hex } = await import("@/lib/hash");
  const mapping: Record<string, string> = {};
  for (const url of job.urls.slice(0, 20)) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) continue;
      const mime = res.headers.get("content-type") ?? "image/png";
      if (!mime.startsWith("image/")) continue;
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength > 25 * 1024 * 1024) continue;
      const fileId = await uploadDirect({
        name: new URL(url).pathname.split("/").pop() ?? "image",
        mime,
        bytes,
        sha256: await sha256Hex(bytes),
        userId: "system",
        workspaceId,
      });
      mapping[url] = fileId;
    } catch {}
  }
  if (Object.keys(mapping).length) {
    const { broadcastToPage } = await import("../durable-objects/client");
    await broadcastToPage(job.pageId, "images_rewritten", { mapping });
  }
}

export async function dedupeOk(key: string, windowMs: number): Promise<boolean> {
  const result = await raw()
    .prepare(
      "INSERT INTO jobs_dedup (key, expires_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at WHERE jobs_dedup.expires_at <= ?",
    )
    .bind(key, plusMs(windowMs), nowIso())
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export { newId, pageBlockIndex, pages, importJobs, eq };
