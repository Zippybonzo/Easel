import { usageRange } from "@/server/ai/admin";
import { usageSummary } from "@/server/ai/usage";
import { json, parseQuery, route } from "@/server/api/handler";
import { requireWorkspaceAdmin } from "@/server/tenancy/context";
import { z } from "zod";

export const GET = route(async (request) => {
  const ctx = await requireWorkspaceAdmin();
  const { range } = parseQuery(
    request,
    z.object({ range: z.enum(["7", "30", "90", "month"]).default("30") }),
  );
  const window = usageRange(range ?? "30");
  return json({
    range: range ?? "30",
    label: window.label,
    ...(await usageSummary(ctx.workspace.id, window.from, window.to)),
  });
});
