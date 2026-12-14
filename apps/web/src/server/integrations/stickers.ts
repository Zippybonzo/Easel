import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { SessionUser } from "../auth/session";
import { all, first, run } from "../db/client";
import { addFileRef, canReadFile, getFile, isImage, removeFileRef } from "../files";

export const MAX_STICKERS = 200;
export const STICKER_NAME = /^[\p{L}\p{N} _'!?&-]{2,32}$/u;

export type Sticker = {
  id: string;
  name: string;
  fileId: string;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
};

export function normaliseStickerName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!STICKER_NAME.test(name))
    throw badRequest("Names are 2-32 characters: letters, numbers, spaces and dashes");
  return name;
}

export async function listStickers(workspaceId: string): Promise<Sticker[]> {
  const rows = await all<{
    id: string;
    name: string;
    file_id: string;
    created_by: string | null;
    created_at: string;
    username: string | null;
    global_name: string | null;
  }>(
    `SELECT s.*, u.username, u.global_name FROM workspace_stickers s
     LEFT JOIN users u ON u.id = s.created_by
     WHERE s.workspace_id = ? ORDER BY s.name COLLATE NOCASE`,
    [workspaceId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    fileId: r.file_id,
    createdBy:
      r.created_by && r.username ? { id: r.created_by, name: r.global_name || r.username } : null,
    createdAt: r.created_at,
  }));
}

export async function createSticker(input: {
  workspaceId: string;
  user: SessionUser;
  name: string;
  fileId: string;
}): Promise<Sticker> {
  const name = normaliseStickerName(input.name);
  const file = await getFile(input.fileId);
  if (
    !file ||
    file.workspaceId !== input.workspaceId ||
    file.kind !== "upload" ||
    !(await canReadFile(input.user, file)).allowed
  )
    throw notFound("File not found");
  if (!isImage(file.mime)) throw badRequest("Stickers must be an image");
  const count = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_stickers WHERE workspace_id = ?",
    [input.workspaceId],
  );
  if ((count?.n ?? 0) >= MAX_STICKERS)
    throw badRequest(`A workspace can have up to ${MAX_STICKERS} stickers`);
  if (
    await first(
      "SELECT 1 AS taken FROM workspace_stickers WHERE workspace_id = ? AND name = ? COLLATE NOCASE",
      [input.workspaceId, name],
    )
  )
    throw conflict(`There's already a sticker called ${name}`);
  if (
    await first(
      "SELECT 1 AS taken FROM workspace_stickers WHERE workspace_id = ? AND file_id = ?",
      [input.workspaceId, file.id],
    )
  )
    throw conflict("That picture is already a sticker");
  const id = newId();
  const now = nowIso();
  await run(
    "INSERT INTO workspace_stickers (id, workspace_id, name, file_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, input.workspaceId, name, file.id, input.user.id, now],
  );
  await addFileRef({ fileId: file.id, refType: "workspace", refId: `sticker:${id}` });
  return {
    id,
    name,
    fileId: file.id,
    createdBy: { id: input.user.id, name: input.user.globalName || input.user.username },
    createdAt: now,
  };
}

export async function deleteSticker(input: {
  workspaceId: string;
  id: string;
  userId: string;
  isAdmin: boolean;
}): Promise<void> {
  const row = await first<{ file_id: string; created_by: string | null }>(
    "SELECT file_id, created_by FROM workspace_stickers WHERE id = ? AND workspace_id = ?",
    [input.id, input.workspaceId],
  );
  if (!row) throw notFound("Sticker not found");
  if (!input.isAdmin && row.created_by !== input.userId)
    throw forbidden("Only admins can remove stickers someone else added");
  await run("DELETE FROM workspace_stickers WHERE id = ? AND workspace_id = ?", [
    input.id,
    input.workspaceId,
  ]);
  await removeFileRef(row.file_id, "workspace", `sticker:${input.id}`);
}
