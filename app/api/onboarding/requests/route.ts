import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { createWorkspaceRequest, listUserRequests } from "@/server/tenancy/requests";
import { getWorkspaceById } from "@/server/tenancy/workspaces";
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
      guildId: z
        .string()
        .regex(/^\d{5,25}$/)
        .nullish(),
      name: z.string().trim().min(1).max(80),
      slug: z.string().trim().max(60),
      message: z.string().max(500).nullish(),
    }),
  );
  const created = await createWorkspaceRequest(user.id, {
    ...body,
    guildId: body.guildId ?? null,
  });
  // Approved on the spot when the platform allows it: the dialog then offers to open it.
  const workspace =
    created.status === "approved" && created.workspaceId
      ? await getWorkspaceById(created.workspaceId)
      : null;
  return json(
    {
      request: created,
      workspace: workspace
        ? { id: workspace.id, slug: workspace.slug, name: workspace.name }
        : null,
    },
    { status: 201 },
  );
});
