import { badRequest, notFound } from "@/lib/errors";
import { isId, newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { and, eq, inArray } from "drizzle-orm";
import type { SessionUser } from "../auth/session";
import { env } from "../cf";
import { all, db } from "../db/client";
import { getWorkspace } from "../db/queries/workspace";
import { fileRefs, files, users, workspace } from "../db/schema";
import { resolvePagePermission } from "../permissions/resolve";
import { atLeast } from "../permissions/types";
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
    where: and(
      eq(files.sha256, input.sha256),
      eq(files.status, "ready"),
      eq(files.uploadedBy, input.userId),
    ),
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

export async function completeUpload(
  fileId: string,
  userId: string,
): Promise<{ id: string; status: string }> {
  const file = await db().query.files.findFirst({ where: eq(files.id, fileId) });
  if (!file || file.uploadedBy !== userId) throw notFound("File not found");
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

async function unindexedFilePages(fileId: string): Promise<string[]> {
  const rows = await all<{ page_id: string }>(
    `SELECT page_id FROM page_block_index WHERE ref_file_id = ?
     UNION SELECT pv.page_id FROM properties p JOIN property_values pv ON pv.property_id = p.id
     WHERE p.type = 'files' AND pv.value_json LIKE ?`,
    [fileId, `%"${fileId}"%`],
  );
  return rows.map((r) => r.page_id);
}

async function sessionUserById(userId: string | null): Promise<SessionUser | null> {
  if (!userId) return null;
  const user = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!user || user.disabled) return null;
  return {
    id: user.id,
    discordId: user.discordId,
    username: user.username,
    globalName: user.globalName,
    avatarUrl: user.avatarUrl,
    email: user.email,
    role: user.role,
    color: user.color,
    discordRoles: user.discordRolesJson ?? [],
    disabled: false,
  };
}

async function uploaderCanEdit(uploadedBy: string | null, pageId: string): Promise<boolean> {
  const uploader = await sessionUserById(uploadedBy);
  return !!uploader && atLeast(await resolvePagePermission(uploader, pageId), "edit");
}

export type FileAccess = { allowed: boolean; publicPage: boolean };

export async function canReadFile(
  user: SessionUser | null,
  file: { id: string; uploadedBy: string | null },
): Promise<FileAccess> {
  const indexed = await filePages(file.id);
  const unindexed: string[] = [];
  for (const pageId of await unindexedFilePages(file.id))
    if (!indexed.includes(pageId) && (await uploaderCanEdit(file.uploadedBy, pageId)))
      unindexed.push(pageId);
  const candidates = [...indexed, ...unindexed];

  for (const pageId of candidates)
    if ((await resolvePagePermission(null, pageId)) !== "none")
      return { allowed: true, publicPage: true };
  if (!user) return { allowed: false, publicPage: false };
  if (file.uploadedBy === user.id) return { allowed: true, publicPage: false };
  const ws = await db().query.workspace.findFirst({ where: eq(workspace.iconFileId, file.id) });
  if (ws) return { allowed: true, publicPage: false };
  for (const pageId of candidates)
    if ((await resolvePagePermission(user, pageId)) !== "none")
      return { allowed: true, publicPage: false };
  return { allowed: false, publicPage: false };
}

const FILE_URL = /\/api\/files\/([0-9A-HJKMNP-TV-Z]{26})/g;

export function fileIdsInBlocks(blocks: unknown[]): { blockId: string; fileId: string }[] {
  const out: { blockId: string; fileId: string }[] = [];
  const walk = (list: any[]) => {
    for (const block of list ?? []) {
      if (!block || typeof block !== "object") continue;
      const found = new Set<string>();
      if (isId(block.props?.fileId)) found.add(block.props.fileId);
      const text = JSON.stringify({ props: block.props ?? null, content: block.content ?? null });
      for (const match of text.matchAll(FILE_URL)) found.add(match[1]!);
      for (const fileId of found) out.push({ blockId: String(block.id ?? ""), fileId });
      if (Array.isArray(block.children)) walk(block.children);
    }
  };
  walk(blocks);
  return out;
}

type RefSource = {
  blocks?: unknown[] | null;
  icon?: unknown;
  cover?: unknown;
};

const fileIdOf = (value: unknown): string | null => {
  const v = value as { type?: string; fileId?: unknown } | null;
  return v?.type === "file" && isId(v.fileId) ? v.fileId : null;
};

export async function syncPageFileRefs(
  pageId: string,
  source: RefSource,
  actor?: SessionUser | null,
): Promise<void> {
  const refTypes: ("block" | "icon" | "cover")[] = [];
  const desired = new Map<
    string,
    { fileId: string; refType: "block" | "icon" | "cover"; refId: string }
  >();
  const want = (fileId: string, refType: "block" | "icon" | "cover", refId: string) =>
    desired.set(`${fileId}|${refType}|${refId}`, { fileId, refType, refId });

  if (source.blocks !== undefined) {
    refTypes.push("block");
    for (const ref of fileIdsInBlocks(source.blocks ?? []))
      want(ref.fileId, "block", `${pageId}:${ref.blockId}`);
  }
  if (source.icon !== undefined) {
    refTypes.push("icon");
    const fileId = fileIdOf(source.icon);
    if (fileId) want(fileId, "icon", pageId);
  }
  if (source.cover !== undefined) {
    refTypes.push("cover");
    const fileId = fileIdOf(source.cover);
    if (fileId) want(fileId, "cover", pageId);
  }
  if (!refTypes.length) return;

  const existing = await all<{ file_id: string; ref_type: string; ref_id: string }>(
    `SELECT file_id, ref_type, ref_id FROM file_refs WHERE page_id = ? AND ref_type IN (${refTypes
      .map(() => "?")
      .join(",")})`,
    [pageId, ...refTypes],
  );
  const have = new Set(existing.map((r) => `${r.file_id}|${r.ref_type}|${r.ref_id}`));

  for (const r of existing)
    if (!desired.has(`${r.file_id}|${r.ref_type}|${r.ref_id}`))
      await removeFileRef(r.file_id, r.ref_type, r.ref_id);

  for (const [key, ref] of desired) {
    if (have.has(key)) continue;
    const file = await getFile(ref.fileId);
    if (!file) continue;
    const trusted = actor
      ? (await canReadFile(actor, file)).allowed
      : await uploaderCanEdit(file.uploadedBy, pageId);
    if (trusted) await addFileRef({ ...ref, pageId });
  }
}

export async function copyPageFileRefs(fromPageId: string, toPageId: string): Promise<void> {
  const refs = await all<{ file_id: string; ref_type: string; ref_id: string }>(
    "SELECT file_id, ref_type, ref_id FROM file_refs WHERE page_id = ?",
    [fromPageId],
  );
  for (const ref of refs)
    await addFileRef({
      fileId: ref.file_id,
      refType: ref.ref_type as "block",
      refId:
        ref.ref_id === fromPageId
          ? toPageId
          : ref.ref_id.startsWith(`${fromPageId}:`)
            ? `${toPageId}${ref.ref_id.slice(fromPageId.length)}`
            : ref.ref_id,
      pageId: toPageId,
    });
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
     WHERE r.file_id IS NULL AND f.status <> 'ready' AND f.created_at < ? LIMIT 500`,
    [cutoff],
  );
  return rows.map((r) => r.id);
}

export { files, fileRefs, inArray };
export * from "./r2";
