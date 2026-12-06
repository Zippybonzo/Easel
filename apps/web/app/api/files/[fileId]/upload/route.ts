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
  const tooLarge = () =>
    new AppError("payload_too_large", "This file is larger than the workspace allows");
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > quotas.perFileBytes) throw tooLarge();
  // OpenNext hands the route a rebuilt request whose body has no known length, which R2
  // refuses. Re-announce the length on Workers; elsewhere (next dev) buffer it instead.
  const body =
    typeof FixedLengthStream === "function" && length > 0 && request.body
      ? request.body.pipeThrough(new FixedLengthStream(length))
      : await request.arrayBuffer();
  if (body instanceof ArrayBuffer && body.byteLength > quotas.perFileBytes) throw tooLarge();
  await env().FILES.put(file.r2Key, body, {
    httpMetadata: { contentType: file.mime },
  });
  return json({ ok: true });
});
