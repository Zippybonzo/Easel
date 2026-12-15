import { badRequest, notFound } from "@/lib/errors";
import { isId, newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { fileIdsInText } from "@/lib/urls";
import { and, eq, inArray } from "drizzle-orm";
import { type SessionUser, toSessionUser } from "../auth/session";
import { env } from "../cf";
import { all, batch, db, first } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { fileRefs, files, users } from "../db/schema";
import { filterVisiblePageIds } from "../permissions/resolve";
import { enqueue } from "../queue/producer";
import { getMembership, getQuotas, getWorkspaceById, isUsable } from "../tenancy/workspaces";
import { deleteObject, headObject, presignGet, presignPut } from "./r2";

const SAFE_NAME = /[^A-Za-z0-9._ -]/g;

export const sanitiseName = (name: string): string =>
  name.replace(SAFE_NAME, "_").slice(0, 200) || "file";

const baseMime = (mime: string) => (mime.split(";")[0] ?? "").trim().toLowerCase();

export const isImage = (mime: string) => {
  const base = baseMime(mime);
  return base.startsWith("image/") && !base.includes("svg") && !base.includes("xml");
};
export const isVideo = (mime: string) => baseMime(mime).startsWith("video/");
export const isAudio = (mime: string) => baseMime(mime).startsWith("audio/");
export const isPdf = (mime: string) => baseMime(mime) === "application/pdf";
export const isInlineSafe = (mime: string) =>
  isImage(mime) || isVideo(mime) || isAudio(mime) || isPdf(mime);

export const FILE_VARIANTS = ["thumb", "medium", "large"] as const;

export const workspaceKeyPrefix = (workspaceId: string) => `ws/${workspaceId}/`;

const keyBelongsTo = (workspaceId: string | null, key: string) =>
  workspaceId ? key.startsWith(workspaceKeyPrefix(workspaceId)) || !key.startsWith("ws/") : false;

async function activeMember(userId: string, workspaceId: string | null): Promise<boolean> {
  if (!workspaceId) return false;
  const workspace = await getWorkspaceById(workspaceId);
  if (!workspace || !isUsable(workspace)) return false;
  return (await getMembership(workspaceId, userId))?.status === "active";
}

const formatLimit = (bytes: number): string =>
  bytes >= 1024 ** 3
    ? `${Math.round(bytes / 1024 ** 3)} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;

async function assertRoomFor(workspaceId: string, size: number): Promise<void> {
  const quotas = await getQuotas(workspaceId);
  if (size > quotas.perFileBytes)
    throw badRequest(`Files must be under ${formatLimit(quotas.perFileBytes)}`);
  const used = await all<{ bytes: number }>(
    "SELECT COALESCE(SUM(size),0) AS bytes FROM files WHERE workspace_id = ? AND kind = 'upload' AND status = 'ready'",
    [workspaceId],
  );
  if ((used[0]?.bytes ?? 0) + size > quotas.storageBytes)
    throw badRequest("The workspace storage quota is full");
}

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
  await assertRoomFor(input.workspaceId, input.size);
  if (input.teamspaceId) {
    const teamspace = await first<{ id: string }>(
      "SELECT id FROM teamspaces WHERE id = ? AND workspace_id = ?",
      [input.teamspaceId, input.workspaceId],
    );
    if (!teamspace) throw notFound("Teamspace not found");
  }

  const existing = await db().query.files.findFirst({
    where: and(
      eq(files.workspaceId, input.workspaceId),
      eq(files.sha256, input.sha256),
      eq(files.status, "ready"),
      eq(files.uploadedBy, input.userId),
    ),
  });
  if (existing) {
    // Keeps the orphan sweep away from a file that is about to be attached again.
    await db().update(files).set({ updatedAt: nowIso() }).where(eq(files.id, existing.id));
    return { fileId: existing.id, deduped: true, key: existing.r2Key };
  }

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
  if (!file || file.uploadedBy !== userId || file.kind !== "upload")
    throw notFound("File not found");
  if (!(await activeMember(userId, file.workspaceId))) throw notFound("File not found");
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
  workspaceId: string;
}): Promise<string> {
  await assertRoomFor(input.workspaceId, input.bytes.byteLength);
  const id = newId();
  const name = sanitiseName(input.name);
  const key = `${workspaceKeyPrefix(input.workspaceId)}uploads/${id}/${name}`;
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
    workspaceId: input.workspaceId,
    kind: "upload",
    createdAt: now,
    updatedAt: now,
  });
  await enqueue({ type: "process_file", fileId: id });
  return id;
}

export async function addFileRef(input: {
  fileId: string;
  refType: "block" | "property" | "icon" | "cover" | "comment" | "workspace" | "form";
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

export type FileRecordLite = {
  id: string;
  uploadedBy: string | null;
  workspaceId: string | null;
  kind: "upload" | "export";
};

export type FileOwner = Pick<FileRecordLite, "id" | "uploadedBy"> &
  Partial<Pick<FileRecordLite, "workspaceId" | "kind">>;

type StoredFile = NonNullable<Awaited<ReturnType<typeof getFile>>>;

export function fileObjectKey(file: StoredFile, variant?: string | null): string | null {
  if (!variant) return keyBelongsTo(file.workspaceId, file.r2Key) ? file.r2Key : null;
  if (!(FILE_VARIANTS as readonly string[]).includes(variant)) return null;
  const key = file.variantsJson?.[variant as (typeof FILE_VARIANTS)[number]];
  return typeof key === "string" && keyBelongsTo(file.workspaceId, key) ? key : null;
}

export async function fileUrl(
  fileId: string,
  variant?: string,
  expiresSeconds = 900,
): Promise<string | null> {
  const file = await getFile(fileId);
  if (!file) return null;
  const key = fileObjectKey(file, variant) ?? fileObjectKey(file);
  return key ? presignGet(key, expiresSeconds) : null;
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

export async function filesById(ids: string[]): Promise<Map<string, FileRecordLite>> {
  const out = new Map<string, FileRecordLite>();
  for (const slice of chunked([...new Set(ids)]))
    for (const row of await all<{
      id: string;
      uploaded_by: string | null;
      workspace_id: string | null;
      kind: "upload" | "export";
    }>(
      `SELECT id, uploaded_by, workspace_id, kind FROM files WHERE id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.id, {
        id: row.id,
        uploadedBy: row.uploaded_by,
        workspaceId: row.workspace_id,
        kind: row.kind,
      });
  return out;
}

async function withFacts(list: FileOwner[]): Promise<FileRecordLite[]> {
  const missing = list.filter((f) => f.workspaceId === undefined || f.kind === undefined);
  const loaded = missing.length ? await filesById(missing.map((f) => f.id)) : new Map();
  return list.map((f) => {
    const stored = loaded.get(f.id);
    return {
      id: f.id,
      uploadedBy: f.uploadedBy,
      workspaceId: f.workspaceId !== undefined ? f.workspaceId : (stored?.workspaceId ?? null),
      kind: f.kind ?? stored?.kind ?? "upload",
    };
  });
}

async function referencingPages(fileIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const slice of chunked([...new Set(fileIds)]))
    for (const row of await all<{ file_id: string; page_id: string }>(
      `SELECT DISTINCT r.file_id, r.page_id FROM file_refs r
       JOIN files f ON f.id = r.file_id
       JOIN pages p ON p.id = r.page_id
       WHERE p.workspace_id = f.workspace_id AND r.file_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.file_id, [...(out.get(row.file_id) ?? []), row.page_id]);
  return out;
}

async function referencingForms(fileIds: string[]): Promise<Map<string, boolean[]>> {
  const out = new Map<string, boolean[]>();
  for (const slice of chunked([...new Set(fileIds)]))
    for (const row of await all<{ file_id: string; require_login: number | null }>(
      `SELECT r.file_id, json_extract(fm.settings_json, '$.requireLogin') AS require_login
       FROM file_refs r
       JOIN files f ON f.id = r.file_id
       JOIN forms fm ON fm.view_id = r.ref_id
       JOIN views v ON v.id = fm.view_id
       JOIN pages p ON p.id = v.database_id
       WHERE r.ref_type = 'form' AND p.workspace_id = f.workspace_id AND p.archived = 0
         AND r.file_id IN (${placeholders(slice)})`,
      slice,
    ))
      out.set(row.file_id, [...(out.get(row.file_id) ?? []), !!row.require_login]);
  return out;
}

export type FileAccess = { allowed: boolean; publicPage: boolean };

const DENIED: FileAccess = { allowed: false, publicPage: false };

/** Files in a form's document are readable by whoever may open the form. */
async function formAccess(
  user: SessionUser | null,
  workspaceId: string,
  requireLogin: boolean[],
): Promise<FileAccess> {
  if (!requireLogin.length) return DENIED;
  const workspace = await getWorkspaceById(workspaceId);
  if (!workspace || !isUsable(workspace)) return DENIED;
  if (requireLogin.includes(false)) {
    if (workspace.settingsJson.allowAnonymousForms !== false)
      return { allowed: true, publicPage: true };
    if (user) return { allowed: true, publicPage: false };
  }
  if (!user) return DENIED;
  const membership = await getMembership(workspaceId, user.id);
  return membership?.status === "active" && membership.role !== "guest"
    ? { allowed: true, publicPage: false }
    : DENIED;
}

export async function fileAccess(
  user: SessionUser | null,
  list: FileOwner[],
): Promise<Map<string, FileAccess>> {
  const out = new Map<string, FileAccess>();
  if (!list.length) return out;
  const facts = await withFacts(list);
  const uploads = facts.filter((f) => f.workspaceId && f.kind === "upload").map((f) => f.id);
  const pagesByFile = await referencingPages(uploads);
  const formsByFile = await referencingForms(uploads);
  const candidates = [...new Set([...pagesByFile.values()].flat())];
  const publicPages = await filterVisiblePageIds(null, candidates);
  const viewerPages = user
    ? await filterVisiblePageIds(
        user,
        candidates.filter((id) => !publicPages.has(id)),
      )
    : new Set<string>();
  const memberships = new Map<string, Promise<boolean>>();
  const isMember = (workspaceId: string) => {
    let known = memberships.get(workspaceId);
    if (!known) {
      known = activeMember(user!.id, workspaceId);
      memberships.set(workspaceId, known);
    }
    return known;
  };
  for (const file of facts) {
    const workspaceId = file.workspaceId;
    if (!workspaceId) {
      out.set(file.id, DENIED);
      continue;
    }
    if (file.kind === "export") {
      const allowed = !!user && file.uploadedBy === user.id && (await isMember(workspaceId));
      out.set(file.id, allowed ? { allowed: true, publicPage: false } : DENIED);
      continue;
    }
    const pages = pagesByFile.get(file.id) ?? [];
    if (pages.some((id) => publicPages.has(id))) {
      out.set(file.id, { allowed: true, publicPage: true });
      continue;
    }
    const forms = formsByFile.get(file.id) ?? [];
    if (!user) {
      out.set(file.id, await formAccess(null, workspaceId, forms));
      continue;
    }
    const viaPage = pages.some((id) => viewerPages.has(id));
    const viaUploader = !viaPage && file.uploadedBy === user.id && (await isMember(workspaceId));
    const viaIcon =
      !viaPage &&
      !viaUploader &&
      ((await getWorkspaceById(workspaceId))?.iconFileId === file.id ||
        !!(await first(
          "SELECT 1 AS found FROM teamspaces WHERE workspace_id = ? AND icon = ? LIMIT 1",
          [workspaceId, `file:${file.id}`],
        )) ||
        !!(await first(
          `SELECT 1 AS found FROM workspace_emoji WHERE workspace_id = ?1 AND file_id = ?2
           UNION ALL SELECT 1 FROM workspace_stickers WHERE workspace_id = ?1 AND file_id = ?2 LIMIT 1`,
          [workspaceId, file.id],
        ))) &&
      (await isMember(workspaceId));
    const viaChat = !viaPage && !viaUploader && !viaIcon && (await inReadableChat(user, file.id));
    out.set(
      file.id,
      viaPage || viaUploader || viaIcon || viaChat
        ? { allowed: true, publicPage: false }
        : await formAccess(user, workspaceId, forms),
    );
  }
  return out;
}

/**
 * An image posted in Easel Chat (`chat_files`) is readable by whoever can read a room it was
 * posted in, checked the same way as the room's socket (members only, gates, chat turned on).
 */
async function inReadableChat(user: SessionUser, fileId: string): Promise<boolean> {
  const rooms = await all<{ room_id: string }>(
    "SELECT DISTINCT room_id FROM chat_files WHERE file_id = ? LIMIT 20",
    [fileId],
  );
  if (!rooms.length) return false;
  // Loaded late: chat's access rules reach back into permissions, which reach files.
  const { admitChatRoom } = await import("../chat/access");
  for (const { room_id } of rooms) if (await admitChatRoom(user, room_id)) return true;
  return false;
}

export async function canReadFile(user: SessionUser | null, file: FileOwner): Promise<FileAccess> {
  return (await fileAccess(user, [file])).get(file.id) ?? DENIED;
}

/** A teamspace's `file:` icon is shown to every member, so it must be one its setter can read. */
export async function requireIconFile(
  icon: string | null | undefined,
  user: SessionUser,
  workspaceId: string | null,
): Promise<void> {
  if (!icon?.startsWith("file:")) return;
  const file = await getFile(icon.slice(5));
  if (!file || file.workspaceId !== workspaceId || !(await canReadFile(user, file)).allowed)
    throw notFound("File not found");
}

async function readableBy(user: SessionUser | null, list: FileOwner[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const [id, access] of await fileAccess(user, list)) if (access.allowed) out.add(id);
  return out;
}

async function inPageWorkspace(pageId: string, list: FileOwner[]): Promise<FileOwner[]> {
  const page = await first<{ workspace_id: string | null }>(
    "SELECT workspace_id FROM pages WHERE id = ?",
    [pageId],
  );
  if (!page?.workspace_id) return [];
  const facts = await withFacts(list);
  return facts.filter((f) => f.kind === "upload" && f.workspaceId === page.workspace_id);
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

type RefTrust = ((list: FileOwner[]) => Promise<Set<string>>) | null;

export async function syncPageFileRefs(
  pageId: string,
  source: RefSource,
  actor?: SessionUser | null,
): Promise<void> {
  await syncRefs(pageId, source, actor ? (list) => readableBy(actor, list) : null);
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
  if (source.blocks !== undefined) refTypes.push("block");
  if (source.icon !== undefined) refTypes.push("icon");
  if (source.cover !== undefined) refTypes.push("cover");
  if (!refTypes.length) return;

  const existing = await all<{ file_id: string; ref_type: string; ref_id: string }>(
    `SELECT file_id, ref_type, ref_id FROM file_refs WHERE page_id = ? AND ref_type IN (${refTypes
      .map(() => "?")
      .join(",")})`,
    [pageId, ...refTypes],
  );
  if (!existing.length && !trust) return;

  const desired = new Map<
    string,
    { fileId: string; refType: "block" | "icon" | "cover"; refId: string }
  >();
  const want = (fileId: string, refType: "block" | "icon" | "cover", refId: string) =>
    desired.set(`${fileId}|${refType}|${refId}`, { fileId, refType, refId });
  if (source.blocks !== undefined)
    for (const ref of fileIdsInBlocks(source.blocks ?? []))
      want(ref.fileId, "block", `${pageId}:${ref.blockId}`);
  const iconId = source.icon !== undefined ? fileIdOf(source.icon) : null;
  if (iconId) want(iconId, "icon", pageId);
  const coverId = source.cover !== undefined ? fileIdOf(source.cover) : null;
  if (coverId) want(coverId, "cover", pageId);

  const have = new Set(existing.map((r) => `${r.file_id}|${r.ref_type}|${r.ref_id}`));
  await batch(
    existing
      .filter((r) => !desired.has(`${r.file_id}|${r.ref_type}|${r.ref_id}`))
      .map((r) =>
        db()
          .delete(fileRefs)
          .where(
            and(
              eq(fileRefs.fileId, r.file_id),
              eq(fileRefs.refType, r.ref_type as any),
              eq(fileRefs.refId, r.ref_id),
            ),
          ),
      ),
  );

  if (!trust) return;
  const missing = [...desired].filter(([key]) => !have.has(key)).map(([, ref]) => ref);
  if (!missing.length) return;
  const found = await filesById(missing.map((ref) => ref.fileId));
  const trusted = await trust(await inPageWorkspace(pageId, [...found.values()]));
  const now = nowIso();
  await batch(
    missing
      .filter((ref) => trusted.has(ref.fileId))
      .map((ref) =>
        db()
          .insert(fileRefs)
          .values({ ...ref, pageId, createdAt: now })
          .onConflictDoNothing(),
      ),
  );
}

export async function syncFormFileRefs(
  viewId: string,
  databaseId: string,
  source: { blocks: unknown[]; cover?: unknown; icon?: unknown },
  actor: SessionUser,
): Promise<void> {
  const wanted = new Set(fileIdsInBlocks(source.blocks).map((ref) => ref.fileId));
  for (const value of [source.cover, source.icon]) {
    const fileId = fileIdOf(value);
    if (fileId) wanted.add(fileId);
  }
  const existing = await all<{ file_id: string }>(
    "SELECT file_id FROM file_refs WHERE ref_type = 'form' AND ref_id = ?",
    [viewId],
  );
  const have = new Set(existing.map((r) => r.file_id));
  for (const fileId of have) if (!wanted.has(fileId)) await removeFileRef(fileId, "form", viewId);
  const added = [...wanted].filter((id) => !have.has(id));
  if (!added.length) return;
  const found = await filesById(added);
  const trusted = await readableBy(actor, await inPageWorkspace(databaseId, [...found.values()]));
  for (const fileId of added)
    if (trusted.has(fileId))
      await addFileRef({ fileId, refType: "form", refId: viewId, pageId: databaseId });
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
  const trusted = await readableBy(
    actor,
    await inPageWorkspace(pageId, [...(await filesById(added)).values()]),
  );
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
    (v): v is string => typeof v === "string" && v.includes("/") && !v.startsWith("data:"),
  );
  const keys = [file.r2Key, ...variants].filter((key) => keyBelongsTo(file.workspaceId, key));
  await Promise.all(keys.map(deleteObject));
  await db().batch([
    db().delete(fileRefs).where(eq(fileRefs.fileId, fileId)),
    db().delete(files).where(eq(files.id, fileId)),
  ] as [any, ...any[]]);
}

export async function unreferencedFiles(
  graceMs = 7 * 86400000,
  workspaceId?: string,
): Promise<string[]> {
  const cutoff = new Date(Date.now() - graceMs).toISOString();
  const rows = await all<{ id: string }>(
    `SELECT f.id FROM files f LEFT JOIN file_refs r ON r.file_id = f.id
     WHERE r.file_id IS NULL AND f.status <> 'ready' AND f.kind = 'upload' AND f.created_at < ?
       ${workspaceId ? "AND f.workspace_id = ?" : ""} LIMIT 500`,
    workspaceId ? [cutoff, workspaceId] : [cutoff],
  );
  return rows.map((r) => r.id);
}

export const EXPORT_RETENTION_MS = 7 * 86400000;

export async function expiredExports(
  graceMs = EXPORT_RETENTION_MS,
  workspaceId?: string,
): Promise<string[]> {
  const cutoff = new Date(Date.now() - graceMs).toISOString();
  const rows = await all<{ id: string }>(
    `SELECT id FROM files WHERE kind = 'export' AND created_at < ?
       ${workspaceId ? "AND workspace_id = ?" : ""} LIMIT 200`,
    workspaceId ? [cutoff, workspaceId] : [cutoff],
  );
  return rows.map((r) => r.id);
}

export { files, fileRefs, inArray };
export * from "./r2";
