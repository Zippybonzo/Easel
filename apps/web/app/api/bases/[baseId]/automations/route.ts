import { zAutomationInput } from "@/bases/automations";
import { json, route } from "@/server/api/handler";
import {
  createAutomation,
  getAutomation,
  listAutomations,
  toDTO,
  webhookToken,
} from "@/server/bases/automations/store";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { requireFeature } from "@/server/plans";

export const GET = route(async (_request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "read");
  const rows = await listAutomations(open);
  const automations = await Promise.all(
    rows.map(async (r) =>
      toDTO(r, open.access === "manage" ? await webhookToken(open, r.id) : null),
    ),
  );
  return json({ automations });
});

export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "manage");
  await requireFeature(open.base.workspaceId, "automations");
  const input = await readBody(request, zAutomationInput);
  const id = await createAutomation(open, input, open.userId!);
  return json(
    { automation: toDTO(await getAutomation(open, id), await webhookToken(open, id)) },
    { status: 201 },
  );
});
