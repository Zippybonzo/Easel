import { notFound } from "@/lib/errors";
import { route } from "@/server/api/handler";
import { isUlid } from "@/server/bases/ident";
import { requireBase } from "@/server/bases/registry";
import { fileObjectKey, getFile, getObject, isInlineSafe, presignGet } from "@/server/files";

const SANDBOX = { "content-security-policy": "sandbox", "x-content-type-options": "nosniff" };
const headerName = (name: string) => name.replace(/[^\x20-\x7e]|["\\;]/g, "_").slice(0, 200);

/**
 * Serves an attachment to anyone who can read the base, but only files the base actually
 * references (tracked in its `_files` table) and only from the base's own workspace.
 */
export const GET = route(async (request, { params }) => {
  const { baseId, fileId } = await params;
  if (!isUlid(fileId)) throw notFound("File not found");
  const open = await requireBase(baseId, "read");
  const ref = await open.store.first(
    `SELECT 1 AS ok FROM ${open.store.table("_files")} WHERE file_id = ? LIMIT 1`,
    [fileId],
  );
  const file = ref ? await getFile(fileId) : null;
  if (!file || file.workspaceId !== open.base.workspaceId) throw notFound("File not found");
  const requested = new URL(request.url).searchParams.get("v");
  const variantKey = requested ? fileObjectKey(file, requested) : null;
  const key = variantKey ?? fileObjectKey(file);
  if (!key) throw notFound("File not found");
  const mime = variantKey ? "image/webp" : file.mime;
  const inline = isInlineSafe(mime);
  if (inline) {
    const url = await presignGet(key, 900);
    if (url)
      return new Response(null, {
        status: 302,
        headers: { location: url, "cache-control": "private, max-age=300", ...SANDBOX },
      });
  }
  const object = await getObject(key);
  if (!object) throw notFound("File not found");
  return new Response(object.body, {
    headers: {
      "content-type": inline ? mime : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${headerName(file.name)}"`,
      "cache-control": "private, max-age=300",
      ...SANDBOX,
    },
  });
});
