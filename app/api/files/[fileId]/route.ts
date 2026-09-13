import { forbidden, notFound } from "@/lib/errors";
import { requireAuthContext, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { publishedInfo } from "@/server/db/queries/shares";
import { deleteFile, filePages, fileUrl, getFile } from "@/server/files";
import { filterVisiblePageIds, resolvePagePermission } from "@/server/permissions";

export const GET = route(async (request, { params }) => {
  const { fileId } = await params;
  const file = await getFile(fileId);
  if (!file) throw notFound("File not found");

  const auth = await getAuth();
  const pageIds = await filePages(fileId);
  let allowed = pageIds.length === 0 && file.uploadedBy === auth?.user.id;
  let publicPage = false;

  for (const pageId of pageIds) {
    if (await publishedInfo(pageId)) {
      publicPage = true;
      allowed = true;
      break;
    }
    if (auth && (await resolvePagePermission(auth.user, pageId)) !== "none") {
      allowed = true;
      break;
    }
  }
  if (!allowed && auth?.user.role === "owner") allowed = true;
  if (!allowed) throw forbidden("You do not have access to this file");

  const variant = new URL(request.url).searchParams.get("v") ?? undefined;
  const ttl = publicPage ? 86400 : 900;
  const url = await fileUrl(fileId, variant, ttl);
  if (!url) {
    const object = await (await import("@/server/files/r2")).getObject(
      variant && (file.variantsJson as any)?.[variant]
        ? (file.variantsJson as any)[variant]
        : file.r2Key,
    );
    if (!object) throw notFound("File not found");
    const isSvg = file.mime === "image/svg+xml";
    return new Response(object.body, {
      headers: {
        "content-type": isSvg ? "application/octet-stream" : file.mime,
        "content-disposition": `${isSvg ? "attachment" : "inline"}; filename="${file.name}"`,
        "cache-control": publicPage ? "public, max-age=86400" : "private, max-age=300",
        "x-content-type-options": "nosniff",
      },
    });
  }
  return Response.redirect(url, 302);
});

export const DELETE = route(async (_request, { params }) => {
  const { fileId } = await params;
  const { user } = await requireAuthContext();
  const file = await getFile(fileId);
  if (!file) throw notFound("File not found");
  if (file.uploadedBy !== user.id && !["owner", "admin"].includes(user.role))
    throw forbidden("Only the uploader or an admin can delete this file");
  await deleteFile(fileId);
  return new Response(null, { status: 204 });
});
