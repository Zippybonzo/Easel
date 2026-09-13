import { badRequest, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq, inArray } from "drizzle-orm";
import { env } from "../cf";
import { all, db } from "../db/client";
import { getWorkspace } from "../db/queries/workspace";
import { fileRefs, files } from "../db/schema";
import { enqueue } from "../queue/producer";
import { deleteObject, headObject, presignGet, presignPut } from "./r2";

const SAFE_NAME = /[^A-Za-z0-9._ -]/g;

export const sanitiseName = (name: string): string =>
  name.replace(SAFE_NAME, "_").slice(0, 200) || "file";

export const isImage = (mime: string) => mime.startsWith("image/") && mime !== "image/svg+xml";
export const isVideo = (mime: string) => mime.startsWith("video/");
export const isAudio = (mime: string) => mime.startsWith("audio/");
export const isPdf = (mime: string) => mime === "application/pdf";

export async function presignUpload(input: {
  name: string;
  mime: string;
  size: number;
  sha256: string;
  userId: string;
  teamspaceId?: string | null;
}): Promise<{
  fileId: string;
  url?: string;
  headers?: Record<string, string>;
  deduped: boolean;
  key: string;
}> {
  const ws = await getWorkspace();
  const settings = ws.settingsJson;
  if (input.size > settings.perFileLimitBytes)
    throw badRequest(
      `Files must be under ${Math.round(settings.perFileLimitBytes / 1024 / 1024 / 1024)} GB`,
    );

  const used = await all<{ bytes: number }>(
    "SELECT COALESCE(SUM(size),0) AS bytes FROM files WHERE status = 'ready'",
  );
  if ((used[0]?.bytes ?? 0) + input.size > settings.storageQuotaBytes)
    throw badRequest("The workspace storage quota is full");

  const existing = await db().query.files.findFirst({
    where: and(eq(files.sha256, input.sha256), eq(files.status, "ready")),
  });
  if (existing) return { fileId: existing.id, deduped: true, key: existing.r2Key };

  const id = newId();
  const name = sanitiseName(input.name);
  const key = `uploads/${id}/${name}`;
  const now = nowIso();
  await db()
    .insert(files)
    .values({
      id,
      r2Key: key,
      name,
      mime: input.mime,
      size: input.size,
      sha256: input.sha256,
      uploadedBy: input.userId,
      status: "pending",
      teamspaceId: input.teamspaceId ?? null,
      createdAt: now,
      updatedAt: now,
    });

  const presigned = await presignPut(key, input.mime);
  return {
    fileId: id,
    key,
    deduped: false,
    url: presigned?.url,
    headers: presigned?.headers,
  };
}

export async function completeUpload(fileId: string): Promise<{ id: string; status: string }> {
  const file = await db().query.files.findFirst({ where: eq(files.id, fileId) });
  if (!file) throw notFound("File not found");
  const head = await headObject(file.r2Key);
  if (!head) {
    await db()
      .update(files)
      .set({ status: "failed", updatedAt: nowIso() })
      .where(eq(files.id, fileId));
    return { id: fileId, status: "failed" };
  }
  await db()
    .update(files)
    .set({ status: "ready", size: head.size, updatedAt: nowIso() })
    .where(eq(files.id, fileId));
  await enqueue({ type: "process_file", fileId });
  return { id: fileId, status: "ready" };
}

export async function uploadDirect(input: {
  name: string;
  mime: string;
  bytes: ArrayBuffer;
  sha256: string;
  userId: string;
}): Promise<string> {
  const id = newId();
  const name = sanitiseName(input.name);
  const key = `uploads/${id}/${name}`;
  await env().FILES.put(key, input.bytes, { httpMetadata: { contentType: input.mime } });
  const now = nowIso();
  await db().insert(files).values({
    id,
    r2Key: key,
    name,
    mime: input.mime,
    size: input.bytes.byteLength,
    sha256: input.sha256,
    uploadedBy: input.userId,
    status: "ready",
    createdAt: now,
    updatedAt: now,
  });
  await enqueue({ type: "process_file", fileId: id });
  return id;
}

export async function addFileRef(input: {
  fileId: string;
  refType: "block" | "property" | "icon" | "cover" | "comment" | "workspace";
  refId: string;
  pageId?: string | null;
}): Promise<void> {
  await db()
    .insert(fileRefs)
    .values({
      fileId: input.fileId,
      refType: input.refType,
      refId: input.refId,
      pageId: input.pageId ?? null,
      createdAt: nowIso(),
    })
    .onConflictDoNothing();
}

export async function removeFileRef(fileId: string, refType: string, refId: string): Promise<void> {
  await db()
    .delete(fileRefs)
    .where(
      and(
        eq(fileRefs.fileId, fileId),
        eq(fileRefs.refType, refType as any),
        eq(fileRefs.refId, refId),
      ),
    );
}

export async function fileUrl(
  fileId: string,
  variant?: string,
  expiresSeconds = 900,
): Promise<string | null> {
  const file = await db().query.files.findFirst({ where: eq(files.id, fileId) });
  if (!file) return null;
  const key =
    variant && file.variantsJson?.[variant as keyof typeof file.variantsJson]
      ? (file.variantsJson[variant as keyof typeof file.variantsJson] as string)
      : file.r2Key;
  return presignGet(key, expiresSeconds);
}

export async function getFile(fileId: string) {
  return db().query.files.findFirst({ where: eq(files.id, fileId) });
}

export async function filePages(fileId: string): Promise<string[]> {
  const rows = await all<{ page_id: string | null }>(
    "SELECT DISTINCT page_id FROM file_refs WHERE file_id = ?",
    [fileId],
  );
  return rows.map((r) => r.page_id).filter((v): v is string => !!v);
}

export async function deleteFile(fileId: string): Promise<void> {
  const file = await db().query.files.findFirst({ where: eq(files.id, fileId) });
  if (!file) return;
  const variants = Object.values(file.variantsJson ?? {}).filter(
    (v): v is string => typeof v === "string" && v.includes("/"),
  );
  await Promise.all([file.r2Key, ...variants].map(deleteObject));
  await db().batch([
    db().delete(fileRefs).where(eq(fileRefs.fileId, fileId)),
    db().delete(files).where(eq(files.id, fileId)),
  ] as [any, ...any[]]);
}

export async function unreferencedFiles(graceMs = 7 * 86400000): Promise<string[]> {
  const cutoff = new Date(Date.now() - graceMs).toISOString();
  const rows = await all<{ id: string }>(
    `SELECT f.id FROM files f LEFT JOIN file_refs r ON r.file_id = f.id
     WHERE r.file_id IS NULL AND f.created_at < ? LIMIT 500`,
    [cutoff],
  );
  return rows.map((r) => r.id);
}

export { files, fileRefs, inArray };
export * from "./r2";
