import { notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { env } from "@/server/cf";
import { db } from "@/server/db/client";
import { files } from "@/server/db/schema";
import { eq } from "drizzle-orm";

export const PUT = route(async (request, { params }) => {
  const { fileId } = await params;
  const { user } = await requireAuthContext();
  const file = await db().query.files.findFirst({ where: eq(files.id, fileId) });
  if (!file || file.uploadedBy !== user.id) throw notFound("File not found");
  await env().FILES.put(file.r2Key, request.body, {
    httpMetadata: { contentType: file.mime },
  });
  return json({ ok: true });
});
