import { forbidden } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { resyncAllRoles } from "@/server/auth/roles";

export const POST = route(async () => {
  const { user } = await requireAuthContext();
  if (!["owner", "admin"].includes(user.role)) throw forbidden("Only admins can resync roles");
  return json(await resyncAllRoles());
});
