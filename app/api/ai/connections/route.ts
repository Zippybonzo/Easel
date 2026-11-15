import { requireAi } from "@/server/ai/config";
import {
  connectionInputSchema,
  createConnection,
  listConnections,
  toConnectionDTO,
} from "@/server/ai/connections/store";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

/** The connected tools this person can use: the workspace's, and their own. Credentials are never returned. */
export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "connectors");
  return json({ connections: await listConnections(ctx, ai) });
});

export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "connectors");
  const input = await parseBody(request, connectionInputSchema);
  const row = await createConnection(ctx, input);
  return json({ connection: toConnectionDTO(row, ctx, ai) }, { status: 201 });
});
