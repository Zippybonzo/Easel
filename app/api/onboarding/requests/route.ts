import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { createWorkspaceRequest, listUserRequests } from "@/server/tenancy/requests";
import { z } from "zod";

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  return json({ requests: await listUserRequests(user.id) });
});

export const POST = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({
      guildId: z.string().regex(/^\d{5,25}$/),
      name: z.string().trim().min(1).max(80),
      slug: z.string().trim().max(60),
      message: z.string().max(500).nullish(),
    }),
  );
  const created = await createWorkspaceRequest(user.id, body);
  return json({ request: created }, { status: 201 });
});
