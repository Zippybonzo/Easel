import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import type { SessionUser } from "../auth/session";
import { all, first, run } from "../db/client";
import { addFileRef, canReadFile, getFile, isImage, removeFileRef } from "../files";

export const MAX_EMOJI = 500;
export const EMOJI_NAME = /^[a-z0-9_-]{2,32}$/;

export type CustomEmoji = {
  id: string;
  name: string;
  fileId: string;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
};

export function normaliseEmojiName(raw: string): string {
  const name = raw
    .trim()
    .toLowerCase()
    .replace(/^:+|:+$/g, "")
    .replace(/[\s.]+/g, "_")
    .replace(/[^a-z0-9_-]/g, "");
  if (!EMOJI_NAME.test(name))
    throw badRequest("Names are 2-32 characters: letters, numbers, dashes and underscores");
  return name;
}

export async function listEmoji(workspaceId: string): Promise<CustomEmoji[]> {
  const rows = await all<{
    id: string;
    name: string;
    file_id: string;
    created_by: string | null;
    created_at: string;
    username: string | null;
    global_name: string | null;
  }>(
    `SELECT e.*, u.username, u.global_name FROM workspace_emoji e
     LEFT JOIN users u ON u.id = e.created_by
     WHERE e.workspace_id = ? ORDER BY e.name`,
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

export async function createEmoji(input: {
  workspaceId: string;
  user: SessionUser;
  name: string;
  fileId: string;
}): Promise<CustomEmoji> {
  const name = normaliseEmojiName(input.name);
  const file = await getFile(input.fileId);
  if (
    !file ||
    file.workspaceId !== input.workspaceId ||
    file.kind !== "upload" ||
    !(await canReadFile(input.user, file)).allowed
  )
    throw notFound("File not found");
  if (!isImage(file.mime)) throw badRequest("Custom emoji must be an image");
  const count = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM workspace_emoji WHERE workspace_id = ?",
    [input.workspaceId],
  );
  if ((count?.n ?? 0) >= MAX_EMOJI)
    throw badRequest(`A workspace can have up to ${MAX_EMOJI} custom emoji`);
  if (
    await first("SELECT 1 AS taken FROM workspace_emoji WHERE workspace_id = ? AND name = ?", [
      input.workspaceId,
      name,
    ])
  )
    throw conflict(`:${name}: is already taken`);
  const id = newId();
  const now = nowIso();
  await run(
    "INSERT INTO workspace_emoji (id, workspace_id, name, file_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, input.workspaceId, name, file.id, input.user.id, now],
  );
  await addFileRef({ fileId: file.id, refType: "workspace", refId: `emoji:${id}` });
  return {
    id,
    name,
    fileId: file.id,
    createdBy: { id: input.user.id, name: input.user.globalName || input.user.username },
    createdAt: now,
  };
}

export async function deleteEmoji(input: {
  workspaceId: string;
  id: string;
  userId: string;
  isAdmin: boolean;
}): Promise<void> {
  const row = await first<{ file_id: string; created_by: string | null }>(
    "SELECT file_id, created_by FROM workspace_emoji WHERE id = ? AND workspace_id = ?",
    [input.id, input.workspaceId],
  );
  if (!row) throw notFound("Emoji not found");
  if (!input.isAdmin && row.created_by !== input.userId)
    throw forbidden("Only admins can remove emoji someone else added");
  await run("DELETE FROM workspace_emoji WHERE id = ? AND workspace_id = ?", [
    input.id,
    input.workspaceId,
  ]);
  await removeFileRef(row.file_id, "workspace", `emoji:${input.id}`);
}
