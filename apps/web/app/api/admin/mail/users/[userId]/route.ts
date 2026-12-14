import { json, parseBody, route } from "@/server/api/handler";
import { setManageAddresses } from "@/server/mail/admin";
import { requireAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

/** The per-user platform authorisation to release one's own addresses. */
export const PATCH = route(async (request, { params }) => {
  const admin = await requireAdmin("mail.write");
  const { userId } = await params;
  const body = await parseBody(request, z.object({ manageAddresses: z.boolean() }));
  await setManageAddresses(admin, userId, body.manageAddresses);
  return json({ ok: true });
});
