import { AppError, notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { env } from "@/server/cf";
import { getFile } from "@/server/files";
import { activeRoleIn } from "@/server/permissions/targets";
import { getQuotas } from "@/server/tenancy/workspaces";

export const PUT = route(async (request, { params }) => {
  const { fileId } = await params;
  const { user } = await requireAuthContext();
  const file = await getFile(fileId);
  if (
    !file ||
    file.uploadedBy !== user.id ||
    file.kind !== "upload" ||
    file.status === "ready" ||
    !file.workspaceId
  )
    throw notFound("File not found");
  if (!(await activeRoleIn(user, file.workspaceId))) throw notFound("File not found");
  const quotas = await getQuotas(file.workspaceId);
  if (Number(request.headers.get("content-length") ?? 0) > quotas.perFileBytes)
    throw new AppError("payload_too_large", "This file is larger than the workspace allows");
  await env().FILES.put(file.r2Key, request.body, {
    httpMetadata: { contentType: file.mime },
  });
  return json({ ok: true });
});
