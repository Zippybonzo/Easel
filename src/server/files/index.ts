import { badRequest, notFound } from "@/lib/errors";
import { isId, newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { fileIdsInText } from "@/lib/urls";
import { and, eq, inArray } from "drizzle-orm";
import { type SessionUser, toSessionUser } from "../auth/session";
import { env } from "../cf";
import { all, db } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { fileRefs, files, users } from "../db/schema";
import { filterVisiblePageIds } from "../permissions/resolve";
import { enqueue } from "../queue/producer";
import { getQuotas } from "../tenancy/workspaces";
import { deleteObject, headObject, presignGet, presignPut } from "./r2";

const SAFE_NAME = /[^A-Za-z0-9._ -]/g;

export const sanitiseName = (name: string): string =>
  name.replace(SAFE_NAME, "_").slice(0, 200) || "file";

export const isImage = (mime: string) => mime.startsWith("image/") && mime !== "image/svg+xml";
export const isVideo = (mime: string) => mime.startsWith("video/");
export const isAudio = (mime: string) => mime.startsWith("audio/");
export const isPdf = (mime: string) => mime === "application/pdf";

const formatLimit = (bytes: number): string =>
  bytes >= 1024 ** 3
    ? `${Math.round(bytes / 1024 ** 3)} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;

export async function presignUpload(input: {
  name: string;
  mime: string;
  size: number;
  sha256: string;
  userId: string;
  workspaceId: string;
  teamspaceId?: string | null;
}): Promise<{
  fileId: string;
  url?: string;
  headers?: Record<string, string>;
  deduped: boolean;
  key: string;
}> {
  const quotas = await getQuotas(input.workspaceId);
  if (input.size > quotas.perFileBytes)
    throw badRequest(`Files must be under ${formatLimit(quotas.perFileBytes)}`);

  const used = await all<{ bytes: number }>(
    "SELECT COALESCE(SUM(size),0) AS bytes FROM files WHERE workspace_id = ? AND kind = 'upload' AND status = 'ready'",
    [input.workspaceId],
  );
  if ((used[0]?.bytes ?? 0) + input.size > quotas.storageBytes)
    throw badRequest("The workspace storage quota is full");

  const existing = await db().query.files.findFirst({
    where: and(
      eq(files.workspaceId, input.workspaceId),
      eq(files.sha256, input.sha256),
      eq(files.status, "ready"),
      eq(files.uploadedBy, input.userId),
    ),
  });
  if (existing) return { fileId: existing.id, deduped: true, key: existing.r2Key };

  const id = newId();
  const name = sanitiseName(input.name);
  const key = `ws/${input.workspaceId}/uploads/${id}/${name}`;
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
      workspaceId: input.workspaceId,
      kind: "upload",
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

export async function sessionUserById(userId: string | null): Promise<SessionUser | null> {
  if (!userId) return null;
  const user = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!user || user.bannedAt) return null;
  return toSessionUser(user);
}

type FileOwner = { id: string; uploadedBy: string | null };

export async function filesById(ids: string[]): Promise<Map<string, FileOwner>> {
  const out = new Map<string, FileOwner>();
  for (const slice of chunked([...new Set(ids)]))
    for (const row of await all<{ id: string; uploaded_by: string | null }>(
      `SELECT id, uploaded_by FROM files WHERE id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.id, { id: row.id, uploadedBy: row.uploaded_by });
  return out;
}

async function referencingPages(fileIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const slice of chunked([...new Set(fileIds)]))
    for (const row of await all<{ file_id: string; page_id: string }>(
      `SELECT DISTINCT file_id, page_id FROM file_refs WHERE page_id IS NOT NULL AND file_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.file_id, [...(out.get(row.file_id) ?? []), row.page_id]);
  return out;
}

export type FileAccess = { allowed: boolean; publicPage: boolean };

export async function fileAccess(
  user: SessionUser | null,
  list: FileOwner[],
): Promise<Map<string, FileAccess>> {
  const out = new Map<string, FileAccess>();
  if (!list.length) return out;
  const pagesByFile = await referencingPages(list.map((f) => f.id));
  const candidates = [...new Set([...pagesByFile.values()].flat())];
  const publicPages = await filterVisiblePageIds(null, candidates);
  const viewerPages = user
    ? await filterVisiblePageIds(
        user,
        candidates.filter((id) => !publicPages.has(id)),
      )
    : new Set<string>();
  let iconFileId: string | null | undefined;
  for (const file of list) {
    const pages = pagesByFile.get(file.id) ?? [];
    if (pages.some((id) => publicPages.has(id))) {
      out.set(file.id, { allowed: true, publicPage: true });
      continue;
    }
    if (!user) {
      out.set(file.id, { allowed: false, publicPage: false });
      continue;
    }
    if (file.uploadedBy === user.id || pages.some((id) => viewerPages.has(id))) {
      out.set(file.id, { allowed: true, publicPage: false });
      continue;
    }
    if (iconFileId === undefined)
      iconFileId = (await db().query.workspace.findFirst())?.iconFileId ?? null;
    out.set(file.id, { allowed: iconFileId === file.id, publicPage: false });
  }
  return out;
}

export async function canReadFile(user: SessionUser | null, file: FileOwner): Promise<FileAccess> {
  return (await fileAccess(user, [file])).get(file.id) ?? { allowed: false, publicPage: false };
}

async function readableBy(user: SessionUser | null, list: FileOwner[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const [id, access] of await fileAccess(user, list)) if (access.allowed) out.add(id);
  return out;
}

export function fileIdsInBlocks(blocks: unknown[]): { blockId: string; fileId: string }[] {
  const out: { blockId: string; fileId: string }[] = [];
  const walk = (list: any[]) => {
    for (const block of list ?? []) {
      if (!block || typeof block !== "object") continue;
      const found = new Set<string>();
      if (isId(block.props?.fileId)) found.add(block.props.fileId);
      const text = JSON.stringify({ props: block.props ?? null, content: block.content ?? null });
      for (const fileId of fileIdsInText(text)) found.add(fileId);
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

export type FileClaim = { userId: string; fileIds: string[] };

type RefTrust = (list: FileOwner[]) => Promise<Set<string>>;

export async function syncPageFileRefs(
  pageId: string,
  source: RefSource,
  actor?: SessionUser | null,
): Promise<void> {
  await syncRefs(pageId, source, async (list) =>
    actor ? readableBy(actor, list) : new Set<string>(),
  );
}

export async function syncClaimedFileRefs(
  pageId: string,
  blocks: unknown[],
  claims: FileClaim[],
): Promise<void> {
  await syncRefs(pageId, { blocks }, async (list) => {
    const trusted = new Set<string>();
    for (const claim of claims) {
      const claimed = list.filter((f) => claim.fileIds.includes(f.id) && !trusted.has(f.id));
      if (!claimed.length) continue;
      const user = await sessionUserById(claim.userId);
      if (user) for (const id of await readableBy(user, claimed)) trusted.add(id);
    }
    return trusted;
  });
}

async function syncRefs(pageId: string, source: RefSource, trust: RefTrust): Promise<void> {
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

  const missing = [...desired].filter(([key]) => !have.has(key)).map(([, ref]) => ref);
  if (!missing.length) return;
  const found = await filesById(missing.map((ref) => ref.fileId));
  const trusted = await trust([...found.values()]);
  for (const ref of missing) if (trusted.has(ref.fileId)) await addFileRef({ ...ref, pageId });
}

export async function propertyFileRefWrites(
  pageId: string,
  propertyId: string,
  fileIds: string[],
  actor: SessionUser | null,
): Promise<any[]> {
  const refId = `${pageId}:${propertyId}`;
  const existing = await all<{ file_id: string }>(
    "SELECT file_id FROM file_refs WHERE ref_type = 'property' AND ref_id = ?",
    [refId],
  );
  const have = new Set(existing.map((r) => r.file_id));
  const wanted = new Set(fileIds);
  const writes: any[] = [];
  for (const slice of chunked([...have].filter((id) => !wanted.has(id))))
    writes.push(
      db()
        .delete(fileRefs)
        .where(
          and(
            eq(fileRefs.refType, "property"),
            eq(fileRefs.refId, refId),
            inArray(fileRefs.fileId, slice),
          ),
        ),
    );
  const added = [...wanted].filter((id) => !have.has(id));
  if (!added.length) return writes;
  const trusted = await readableBy(actor, [...(await filesById(added)).values()]);
  const now = nowIso();
  for (const fileId of added)
    if (trusted.has(fileId))
      writes.push(
        db()
          .insert(fileRefs)
          .values({ fileId, refType: "property", refId, pageId, createdAt: now })
          .onConflictDoNothing(),
      );
  return writes;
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
