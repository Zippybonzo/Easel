import { propertyType } from "@/database/properties/registry";
import { badRequest } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq } from "drizzle-orm";
import { toSessionUser } from "../auth/session";
import { env } from "../cf";
import { publishResync } from "../collab/database";
import { all, db, run } from "../db/client";
import { loadProperties } from "../db/queries/database";
import { createPage } from "../db/queries/pages";
import { createDatabase, createProperty } from "../db/queries/properties";
import { createRow } from "../db/queries/row-writes";
import { importJobs, pageDocuments, pages, users } from "../db/schema";
import { blocksToPlainText } from "../durable-objects/yjs-blocks";
import { inferPropertyType, parseCsv } from "../export/csv";
import { inflateRaw, readZip } from "../export/zip";
import { workspaceKeyPrefix } from "../files";
import { requireParentPermission } from "../permissions/targets";
import { enqueue } from "../queue/producer";
import { getQuotas, getWorkspaceById, isUsable } from "../tenancy/workspaces";
import { extractTitle, markdownToBlocks } from "./markdown-parser";

export type ImportTarget = {
  parentType: "teamspace" | "page" | "workspace_private";
  parentId: string | null;
  workspaceId: string;
};

async function workspaceIsActive(workspaceId: string): Promise<boolean> {
  const ws = await getWorkspaceById(workspaceId);
  return !!ws && isUsable(ws);
}

const importKey = (workspaceId: string, jobId: string) =>
  `${workspaceKeyPrefix(workspaceId)}imports/${jobId}`;

export async function createImportJob(input: {
  userId: string;
  kind: "notion_zip" | "markdown" | "csv" | "html";
  bytes: ArrayBuffer;
  target: ImportTarget;
  filename: string;
}): Promise<string> {
  const { workspaceId } = input.target;
  const quotas = await getQuotas(workspaceId);
  if (input.bytes.byteLength > quotas.perFileBytes)
    throw badRequest("This file is larger than the workspace allows");
  const id = newId();
  const now = nowIso();
  const objectKey = importKey(workspaceId, id);
  await env().FILES.put(objectKey, input.bytes);
  await db()
    .insert(importJobs)
    .values({
      id,
      userId: input.userId,
      workspaceId,
      kind: input.kind,
      status: "queued",
      progress: "0",
      total: "0",
      message: input.filename,
      resultJson: { target: input.target, filename: input.filename, objectKey },
      createdAt: now,
      updatedAt: now,
    });
  await enqueue({ type: "import_step", importJobId: id, step: 0 });
  return id;
}

export async function importStatus(id: string, userId: string, workspaceId?: string) {
  return db().query.importJobs.findFirst({
    where: and(
      eq(importJobs.id, id),
      eq(importJobs.userId, userId),
      workspaceId ? eq(importJobs.workspaceId, workspaceId) : undefined,
    ),
  });
}

async function canWriteTarget(
  userId: string,
  target: ImportTarget,
  workspaceId: string,
): Promise<boolean> {
  const user = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!user || user.bannedAt) return false;
  try {
    const destination = await requireParentPermission(
      toSessionUser(user),
      target.parentType,
      target.parentId,
      "edit",
      workspaceId,
    );
    return destination.workspaceId === workspaceId;
  } catch {
    return false;
  }
}

export async function runImportStep(importJobId: string, step: number): Promise<void> {
  const job = await db().query.importJobs.findFirst({ where: eq(importJobs.id, importJobId) });
  if (!job || job.status === "done" || job.status === "failed") return;
  const stored = job.resultJson as { target?: ImportTarget; objectKey?: string } | null;
  const workspaceId = job.workspaceId ?? stored?.target?.workspaceId ?? null;
  const target = stored?.target && workspaceId ? { ...stored.target, workspaceId } : null;
  const objectKey = stored?.objectKey ?? `imports/${importJobId}`;
  const object = await env().FILES.get(objectKey);
  if (!object) return fail(importJobId, "Upload expired");
  if (!target || !workspaceId || !(await workspaceIsActive(workspaceId)))
    return fail(importJobId, "This workspace is unavailable");
  if (!(await canWriteTarget(job.userId, target, workspaceId)))
    return fail(importJobId, "You no longer have access to the destination");

  try {
    await db()
      .update(importJobs)
      .set({ status: "running", updatedAt: nowIso() })
      .where(eq(importJobs.id, importJobId));

    const bytes = new Uint8Array(await object.arrayBuffer());
    let created = 0;

    if (job.kind === "notion_zip")
      created = await importNotionZip(bytes, target, job.userId, importJobId);
    else if (job.kind === "csv")
      created = await importCsv(
        new TextDecoder().decode(bytes),
        target,
        job.userId,
        job.message ?? "Imported",
      );
    else if (job.kind === "markdown")
      created = await importMarkdownFile(
        new TextDecoder().decode(bytes),
        target,
        job.userId,
        job.message ?? "Imported",
      );
    else
      created = await importMarkdownFile(
        htmlToMarkdown(new TextDecoder().decode(bytes)),
        target,
        job.userId,
        job.message ?? "Imported",
      );

    await db()
      .update(importJobs)
      .set({
        status: "done",
        progress: String(created),
        total: String(created),
        updatedAt: nowIso(),
      })
      .where(eq(importJobs.id, importJobId));
    await env().FILES.delete(objectKey);
  } catch (error) {
    await fail(importJobId, String((error as Error).message ?? error));
  }
}

async function fail(id: string, message: string): Promise<void> {
  await db()
    .update(importJobs)
    .set({ status: "failed", message, updatedAt: nowIso() })
    .where(eq(importJobs.id, id));
}

async function importNotionZip(
  bytes: Uint8Array,
  target: ImportTarget,
  userId: string,
  jobId: string,
): Promise<number> {
  const entries = readZip(bytes);
  const decoder = new TextDecoder();
  const markdownFiles: { path: string; text: string }[] = [];
  const csvFiles: { path: string; text: string }[] = [];
  const assets: { path: string; bytes: Uint8Array }[] = [];

  for (const [path, raw] of entries) {
    if (path.endsWith("/")) continue;
    let data = raw;
    try {
      if (path.endsWith(".md") || path.endsWith(".csv")) data = await maybeInflate(raw);
    } catch {}
    if (path.endsWith(".md")) markdownFiles.push({ path, text: decoder.decode(data) });
    else if (path.endsWith(".csv")) csvFiles.push({ path, text: decoder.decode(data) });
    else assets.push({ path, bytes: data });
  }

  const total = markdownFiles.length + csvFiles.length;
  await db()
    .update(importJobs)
    .set({ total: String(total), updatedAt: nowIso() })
    .where(eq(importJobs.id, jobId));

  const pageIdByPath = new Map<string, string>();
  const folderPageId = new Map<string, string>();
  let created = 0;

  const sorted = markdownFiles.sort((a, b) => a.path.split("/").length - b.path.split("/").length);

  for (const file of sorted) {
    const segments = file.path.split("/");
    const parentFolder = segments.slice(0, -1).join("/");
    const parentId = folderPageId.get(parentFolder) ?? target.parentId;
    const parentType = folderPageId.has(parentFolder) ? "page" : target.parentType;

    const { title, body } = extractTitle(file.text);
    const blocks = markdownToBlocks(body);
    const page = await createPage({
      parentType: parentType as any,
      parentId,
      title: title || cleanName(segments[segments.length - 1]!),
      actorId: userId,
      workspaceId: target.workspaceId,
    });
    await db()
      .update(pageDocuments)
      .set({
        snapshotJson: blocks,
        plainText: blocksToPlainText(blocks),
        updatedAt: nowIso(),
      })
      .where(eq(pageDocuments.pageId, page.id));

    pageIdByPath.set(file.path, page.id);
    const folderKey = file.path.replace(/\.md$/, "");
    folderPageId.set(folderKey, page.id);
    created++;
    await enqueue({ type: "index_page", pageId: page.id });
    await db()
      .update(importJobs)
      .set({ progress: String(created), updatedAt: nowIso() })
      .where(eq(importJobs.id, jobId));
  }

  for (const file of csvFiles) {
    const segments = file.path.split("/");
    const parentFolder = segments.slice(0, -1).join("/");
    const parentId = folderPageId.get(parentFolder) ?? target.parentId;
    const parentType = folderPageId.has(parentFolder) ? "page" : target.parentType;
    await importCsv(
      file.text,
      { parentType: parentType as any, parentId, workspaceId: target.workspaceId },
      userId,
      cleanName(segments[segments.length - 1]!),
    );
    created++;
  }

  if (assets.length) {
    const { uploadDirect } = await import("../files");
    const { sha256Hex } = await import("@/lib/hash");
    for (const asset of assets.slice(0, 200)) {
      const name = asset.path.split("/").pop() ?? "file";
      const mime = mimeFor(name);
      try {
        await uploadDirect({
          name,
          mime,
          bytes: asset.bytes.buffer.slice(
            asset.bytes.byteOffset,
            asset.bytes.byteOffset + asset.bytes.byteLength,
          ) as ArrayBuffer,
          sha256: await sha256Hex(asset.bytes.buffer as ArrayBuffer),
          userId,
          workspaceId: target.workspaceId,
        });
      } catch {}
    }
  }

  return created;
}

async function maybeInflate(raw: Uint8Array): Promise<Uint8Array> {
  if (raw.length > 2 && raw[0] === 0x78) return inflateRaw(raw);
  const text = new TextDecoder().decode(raw.subarray(0, 16));
  const hasControlBytes = [...text].some((c) => c.charCodeAt(0) < 9);
  if (hasControlBytes) return inflateRaw(raw);
  return raw;
}

const cleanName = (name: string) =>
  name
    .replace(/\.(md|csv)$/i, "")
    .replace(/\s+[0-9a-f]{32}$/i, "")
    .trim();

function mimeFor(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    pdf: "application/pdf",
    mp4: "video/mp4",
    mp3: "audio/mpeg",
  };
  return map[ext] ?? "application/octet-stream";
}

export async function importCsv(
  text: string,
  target: ImportTarget,
  userId: string,
  title: string,
): Promise<number> {
  const rows = parseCsv(text);
  if (!rows.length) return 0;
  const header = rows[0]!;
  const body = rows.slice(1);

  const { databaseId } = await createDatabase({
    parentType: target.parentType as any,
    parentId: target.parentId,
    title: cleanName(title),
    actorId: userId,
    workspaceId: target.workspaceId,
    withDefaultProperties: false,
  });

  const props = await loadProperties(databaseId);
  const titleProp = props.find((p) => p.type === "title")!;
  const columnProps: { index: number; propertyId: string; type: string }[] = [
    { index: 0, propertyId: titleProp.id, type: "title" },
  ];

  for (let i = 1; i < header.length; i++) {
    const columnValues = body.map((r) => r[i] ?? "");
    const type = inferPropertyType(columnValues) as any;
    const options =
      type === "select" || type === "multi_select"
        ? [
            ...new Set(
              columnValues.flatMap((v) => v.split(",").map((s) => s.trim())).filter(Boolean),
            ),
          ]
            .slice(0, 100)
            .map((name) => ({ name }))
        : undefined;
    const created = await createProperty({
      databaseId,
      name: header[i] || `Column ${i + 1}`,
      type,
      actorId: userId,
      options,
    });
    columnProps.push({ index: i, propertyId: created.id, type });
  }

  const refreshed = await loadProperties(databaseId);
  const byId = new Map(refreshed.map((p) => [p.id, p]));

  for (const row of body.slice(0, 5000)) {
    const values: Record<string, unknown> = {};
    for (const column of columnProps) {
      const prop = byId.get(column.propertyId);
      if (!prop) continue;
      const raw = row[column.index] ?? "";
      const core = propertyType(prop.type);
      const parsed = core.parse(raw, prop.config, { options: prop.options });
      if (parsed !== undefined) values[prop.id] = parsed;
    }
    await createRow({
      databaseId,
      values,
      actorId: userId,
      title: row[0] ?? "",
      skipAutomations: true,
      skipPublish: true,
    });
  }
  publishResync(userId, databaseId);

  await run("UPDATE pages SET title = ? WHERE id = ?", [cleanName(title), databaseId]);
  return body.length;
}

export async function importMarkdownFile(
  text: string,
  target: ImportTarget,
  userId: string,
  filename: string,
): Promise<number> {
  const { title, body } = extractTitle(text);
  const blocks = markdownToBlocks(body);
  const page = await createPage({
    parentType: target.parentType as any,
    parentId: target.parentId,
    title: title || cleanName(filename),
    actorId: userId,
    workspaceId: target.workspaceId,
  });
  await db()
    .update(pageDocuments)
    .set({ snapshotJson: blocks, plainText: blocksToPlainText(blocks), updatedAt: nowIso() })
    .where(eq(pageDocuments.pageId, page.id));
  await enqueue({ type: "index_page", pageId: page.id });
  return 1;
}

export function htmlToMarkdown(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(
      /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_m, l, t) => `\n${"#".repeat(Number(l))} ${strip(t)}\n`,
    )
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, t) => `\n- ${strip(t)}`)
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, t) => `\n> ${strip(t)}\n`)
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, t) => `\n\`\`\`\n${strip(t)}\n\`\`\`\n`)
    .replace(
      /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_m, h, t) => `[${strip(t)}](${h})`,
    )
    .replace(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi, (_m, s) => `![](${s})`)
    .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, "**$1**")
    .replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, "*$1*")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const strip = (s: string) => s.replace(/<[^>]+>/g, "").trim();

export { markdownToBlocks, extractTitle };
