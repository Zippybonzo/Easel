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
    if (url) return new Response(null, { status: 302, headers: { location: url, ...SANDBOX } });
  }

  const object = await getObject(key);
  if (!object) throw notFound("File not found");
  return new Response(object.body, {
    headers: {
      "content-type": inline ? mime : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${headerName(file.name)}"`,
      "cache-control": publicPage ? "public, max-age=86400" : "private, max-age=300",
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
