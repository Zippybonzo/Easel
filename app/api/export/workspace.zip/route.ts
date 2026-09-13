import { forbidden } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { enqueue } from "@/server/queue/producer";

export const POST = route(async () => {
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role))
    throw forbidden("Only admins can export the whole workspace");
  const exportId = newId();
  await enqueue({ type: "export_build", exportId, userId: user.id, scope: "workspace" });
  return json({ exportId, status: "queued" }, { status: 202 });
});
