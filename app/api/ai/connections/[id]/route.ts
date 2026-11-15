import {
  agentsUsing,
  connectionPatchSchema,
  deleteConnection,
  getConnectionFor,
  toConnectionDTO,
  updateConnection,
} from "@/server/ai/connections/store";
import { requireAi } from "@/server/ai/config";
import { json, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";

type Params = RouteContext<{ id: string }>;

export const GET = route(async (_request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "connectors");
  const row = await getConnectionFor(ctx, id);
  return json({ connection: toConnectionDTO(row, ctx, ai), agents: await agentsUsing(ctx, id) });
});

export const PATCH = route(async (request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "connectors");
  const patch = await parseBody(request, connectionPatchSchema);
  const row = await updateConnection(ctx, id, patch);
  return json({ connection: toConnectionDTO(row, ctx, ai) });
});

export const DELETE = route(async (_request, { params }: Params) => {
  const { id } = await params;
  const ctx = await requireWorkspaceContext();
  await deleteConnection(ctx, id);
  return json({ ok: true });
});
