import { forbidden, notFound } from "@/lib/errors";
import { requireAuthContext, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import {
  canReadFile,
  deleteFile,
  fileObjectKey,
  getFile,
  getObject,
  isInlineSafe,
  presignGet,
} from "@/server/files";
import { activeRoleIn } from "@/server/permissions/targets";

const headerName = (name: string) => name.replace(/[^\x20-\x7e]|["\\;]/g, "_").slice(0, 200);

const SANDBOX = {
  "content-security-policy": "sandbox",
  "x-content-type-options": "nosniff",
};

function servedRange(object: R2ObjectBody): { offset: number; length: number } | null {
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (!range) return null;
  const offset =
    range.suffix !== undefined ? Math.max(0, object.size - range.suffix) : (range.offset ?? 0);
  const length = range.length ?? object.size - offset;
  return length > 0 ? { offset, length } : null;
}

export const GET = route(async (request, { params }) => {
  const { fileId } = await params;
  const file = await getFile(fileId);
  if (!file) throw notFound("File not found");

  const auth = await getAuth();
  const { allowed, publicPage } = await canReadFile(auth?.user ?? null, file);
  if (!allowed) throw notFound("File not found");

  const requested = new URL(request.url).searchParams.get("v");
  const variantKey = requested ? fileObjectKey(file, requested) : null;
  const key = variantKey ?? fileObjectKey(file);
  if (!key) throw notFound("File not found");
  const mime = variantKey ? "image/webp" : file.mime;
  const inline = isInlineSafe(mime);

  if (inline) {
    const url = await presignGet(key, publicPage ? 86400 : 900);
    // Without a cache lifetime every render of an <img> came back through the Worker for
    // a fresh signature. The redirect is cached for less than the URL stays valid, and
    // for no longer than a proxied body would be (below).
    if (url)
      return new Response(null, {
        status: 302,
        headers: {
          location: url,
          "cache-control": publicPage ? "public, max-age=3600" : "private, max-age=300",
          ...SANDBOX,
        },
      });
  }

  // Media elements seek with Range requests, and Safari will not play video without them.
  // R2 refuses a range it cannot satisfy; sending the whole object is also a valid answer.
  const ranged = request.headers.has("range");
  const object = ranged
    ? await getObject(key, { range: request.headers }).catch(() => getObject(key))
    : await getObject(key);
  if (!object) throw notFound("File not found");
  const range = ranged ? servedRange(object) : null;
  return new Response(object.body, {
    status: range ? 206 : 200,
    headers: {
      "content-type": inline ? mime : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${headerName(file.name)}"`,
      "cache-control": publicPage ? "public, max-age=86400" : "private, max-age=300",
      "accept-ranges": "bytes",
      ...(range
        ? {
            "content-range": `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`,
            "content-length": String(range.length),
          }
        : {}),
      ...SANDBOX,
    },
  });
});

export const DELETE = route(async (_request, { params }) => {
  const { fileId } = await params;
  const { user } = await requireAuthContext();
  const file = await getFile(fileId);
  if (!file) throw notFound("File not found");
  const access = await activeRoleIn(user, file.workspaceId);
  if (!access) throw notFound("File not found");
  if (file.uploadedBy !== user.id && access.role !== "owner" && access.role !== "admin")
    throw forbidden("Only the uploader or an admin can delete this file");
  await deleteFile(fileId);
  return new Response(null, { status: 204 });
});
