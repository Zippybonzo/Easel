import { json, route } from "@/server/api/handler";
import { getAutomation, listRuns } from "@/server/bases/automations/store";
import { requireBase } from "@/server/bases/registry";

export const GET = route(async (_request, { params }) => {
  const { baseId, automationId } = await params;
  const open = await requireBase(baseId, "read");
  await getAutomation(open, automationId);
  return json({ runs: await listRuns(open, automationId, 50) });
});
