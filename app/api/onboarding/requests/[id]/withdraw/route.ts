import { json, requireAuthContext, route } from "@/server/api/handler";
import { withdrawRequest } from "@/server/tenancy/requests";

export const POST = route(async (_request, { params }) => {
  const { id } = await params;
  const { user } = await requireAuthContext();
  await withdrawRequest(user.id, id);
  return json({ ok: true });
});
