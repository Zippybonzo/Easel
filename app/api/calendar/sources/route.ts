import { json, route } from "@/server/api/handler";
import { listCalendarSources } from "@/server/calendar/sources";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async () => {
  const ctx = await requireWorkspaceContext();
  return json({ databases: await listCalendarSources(ctx.workspace.id, ctx.user) });
});
