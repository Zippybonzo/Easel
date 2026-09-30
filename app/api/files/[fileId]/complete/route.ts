import { json, requireAuthContext, route } from "@/server/api/handler";
import { completeUpload } from "@/server/files";

export const POST = route(async (_request, { params }) => {
  const { fileId } = await params;
  const { user } = await requireAuthContext();
  return json(await completeUpload(fileId, user.id));
});
