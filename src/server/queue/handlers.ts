import { newId } from "@/lib/ids";
import { nowIso, plusMs } from "@/lib/time";
import { eq } from "drizzle-orm";
import { sendDiscordDm, sendDiscordWebhook, workspaceWebhookUrl } from "../auth/discord";
import { edgePutJson } from "../cache/edge";
import { env } from "../cf";
import { all, db, first, run } from "../db/client";
import { createNotification, getPrefs } from "../db/queries/notifications";
import { archiveSubtree } from "../db/queries/pages";
import { recomputeDatabase, recomputeRows } from "../db/queries/recompute";
import { createVersion, lastVersionAt } from "../db/queries/versions";
import { files, importJobs, pageBlockIndex, pageDocuments, pages } from "../db/schema";
import { deleteFile, sessionUserById, syncClaimedFileRefs, unreferencedFiles } from "../files";
import { processFile } from "../files/variants";
import { materialiseShares } from "../permissions/materialise";
import { indexPage } from "../search";
import { syncWorkspaceMembers } from "../tenancy/sync";
import { rollupUsage } from "../tenancy/usage";
import { activeMemberIds, getWorkspaceById } from "../tenancy/workspaces";
import { enqueue } from "./producer";
import type { Job } from "./types";

const EMBED_TIMEOUT = 8000;

export async function handleJob(job: Job): Promise<void> {
  switch (job.type) {
    case "index_page":
      return void (await indexPage(job.pageId));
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
    case "gc_files":
      return handleGcFiles();
    case "repeat_templates":
      return handleRepeatTemplates();
    case "import_step":
      return handleImportStep(job);
    case "export_build":
      return handleExportBuild(job);
    case "rewrite_external_images":
      return handleRewriteImages(job);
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

async function handleNotify(job: Extract<Job, { type: "notify" }>): Promise<void> {
  await createNotification({
    userId: job.userId,
    kind: job.kind,
    payload: job.payload,
    pageId: job.pageId,
    actorId: job.actorId,
  });

  const prefs = await getPrefs(job.userId);
  if (!prefs.discordDm?.[job.kind]) return;

  const key = `digest:${job.userId}`;
  const pending = ((await env().CACHE.get(key, "json")) as string[] | null) ?? [];
  const page = job.pageId
    ? await first<{ title: string }>("SELECT title FROM pages WHERE id = ?", [job.pageId])
    : null;
  const snippet = String(job.payload.snippet ?? "").slice(0, 140);
  const line = `**${labelFor(job.kind)}**${page ? ` in ${page.title || "Untitled"}` : ""}${
    snippet ? `: ${snippet}` : ""
  }${job.pageId ? ` — ${env().APP_URL}/${job.pageId}` : ""}`;
  const next = [...pending, line].slice(-20);

  await env().CACHE.put(key, JSON.stringify(next), { expirationTtl: 600 });
  // Only the first line of a digest window schedules the flush.
  if (!pending.length)
    await enqueue({ type: "notify", userId: job.userId, kind: "__flush", payload: {} }, 300);
}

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
  };
  return labels[kind] ?? kind;
}

export async function flushDigest(userId: string): Promise<void> {
  const key = `digest:${userId}`;
  const pending = ((await env().CACHE.get(key, "json")) as string[] | null) ?? [];
  if (!pending.length) return;
  await env().CACHE.delete(key);
  const user = await first<{ discord_id: string }>("SELECT discord_id FROM users WHERE id = ?", [
    userId,
  ]);
  if (!user) return;
  await sendDiscordDm(user.discord_id, pending.join("\n"));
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
  const ids = await unreferencedFiles();
  for (const id of ids) await deleteFile(id);
}

async function handleRepeatTemplates(): Promise<void> {
  const { all } = await import("../db/client");
  const viewRows = await all<{ id: string; database_id: string; options_json: string | null }>(
    "SELECT id, database_id, options_json FROM views WHERE options_json LIKE '%\"repeat\"%'",
  );
  const { createRow } = await import("../db/queries/row-writes");
  const now = new Date();
  for (const view of viewRows) {
    const options = view.options_json ? JSON.parse(view.options_json) : {};
    const repeat = options.repeat;
    if (!repeat?.enabled || !repeat.templateId) continue;
    const last = repeat.lastRunAt ? new Date(repeat.lastRunAt) : null;
    if (!isDue(repeat, now, last)) continue;
    try {
      await createRow({
        databaseId: view.database_id,
        actorId: "system",
        templateId: repeat.templateId,
      });
    } catch (error) {
      console.warn("repeat template skipped", view.id, error);
      continue;
    }
    await run("UPDATE views SET options_json = ? WHERE id = ?", [
      JSON.stringify({ ...options, repeat: { ...repeat, lastRunAt: now.toISOString() } }),
      view.id,
    ]);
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
  const { exportPageZip, exportWorkspaceZip } = await import("../export");
  const viewer = await sessionUserById(job.userId);
  const bytes =
    job.scope === "workspace"
      ? await exportWorkspaceZip(viewer)
      : await exportPageZip(job.targetId!, {
          withSubpages: true,
          format: (job.format as any) ?? "markdown",
          viewer,
        });
  const key = `exports/${job.exportId}.zip`;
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
      createdAt: now,
      updatedAt: now,
    });
  await createNotification({
    userId: job.userId,
    kind: "export_ready",
    payload: { fileId: job.exportId, scope: job.scope },
  });
}

async function handleRewriteImages(
  job: Extract<Job, { type: "rewrite_external_images" }>,
): Promise<void> {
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
  const existing = await first<{ expires_at: string }>(
    "SELECT expires_at FROM jobs_dedup WHERE key = ?",
    [key],
  );
  const now = Date.now();
  if (existing && new Date(existing.expires_at).getTime() > now) return false;
  await run(
    "INSERT INTO jobs_dedup (key, expires_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at",
    [key, plusMs(windowMs)],
  );
  return true;
}

export { newId, pageBlockIndex, pages, importJobs, eq };
