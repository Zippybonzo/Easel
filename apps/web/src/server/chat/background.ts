import { BACKGROUND_MAX_BYTES, type ChatBackground, parseBackground } from "@/lib/chat/background";
import { badRequest, notFound } from "@/lib/errors";
import { PROFILE_IMAGE_TYPES } from "@/lib/profile";
import { first } from "../db/client";
import { type ChatCtx, requireRoom } from "./access";

/**
 * Checks a backdrop someone chose for a conversation. A colour or preset only has to be one we
 * know; a picture has to be one of their own uploads in this workspace (so it counts against
 * the workspace's storage like any upload, and nobody can point a backdrop at someone else's
 * file), small enough, and a kind of picture browsers draw.
 */
export async function checkBackground(
  ctx: ChatCtx,
  _roomId: string,
  input: unknown,
): Promise<ChatBackground> {
  const bg = parseBackground(input);
  if (!bg) throw badRequest("That isn’t a backdrop Easel knows");
  if (bg.kind !== "image") return bg;
  const file = await first<{
    uploaded_by: string | null;
    workspace_id: string | null;
    mime: string;
    size: number;
    status: string;
    kind: string;
  }>("SELECT uploaded_by, workspace_id, mime, size, status, kind FROM files WHERE id = ?", [
    bg.fileId,
  ]);
  if (
    !file ||
    file.uploaded_by !== ctx.user.id ||
    file.workspace_id !== ctx.workspaceId ||
    file.kind !== "upload"
  )
    throw notFound("File not found");
  if (file.status !== "ready") throw badRequest("That upload hasn’t finished");
  const mime = (file.mime.split(";")[0] ?? "").trim().toLowerCase();
  if (!(PROFILE_IMAGE_TYPES as readonly string[]).includes(mime))
    throw badRequest("Use a PNG, JPEG, WebP or GIF");
  if (file.size > BACKGROUND_MAX_BYTES)
    throw badRequest(
      `Pictures for a backdrop must be under ${BACKGROUND_MAX_BYTES / 1024 / 1024} MB`,
    );
  return bg;
}

/**
 * The picture behind a conversation, when this person may see the conversation and `fileId` is
 * the one it currently uses. Pictures are served from here rather than the file route because
 * the setter's upload isn't theirs to share any other way.
 */
export async function sharedBackgroundMedia(
  ctx: ChatCtx,
  roomId: string,
  fileId: string | null,
): Promise<{ key: string; mime: string } | null> {
  if (!fileId) return null;
  const { room } = await requireRoom(ctx, roomId);
  const bg = parseBackground(room.background_json);
  if (bg?.kind !== "image" || bg.fileId !== fileId) return null;
  const file = await first<{ r2_key: string; mime: string; workspace_id: string | null }>(
    "SELECT r2_key, mime, workspace_id FROM files WHERE id = ? AND status = 'ready' AND kind = 'upload'",
    [fileId],
  );
  if (!file || file.workspace_id !== ctx.workspaceId) return null;
  if (!file.r2_key.startsWith(`ws/${ctx.workspaceId}/`)) return null;
  const mime = (file.mime.split(";")[0] ?? "").trim().toLowerCase();
  return (PROFILE_IMAGE_TYPES as readonly string[]).includes(mime)
    ? { key: file.r2_key, mime }
    : null;
}
