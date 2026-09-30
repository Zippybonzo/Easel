import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { convertToDatabase } from "@/server/templates/apply";
import { z } from "zod";

const body = z.object({
  layout: z.enum(["table", "board", "gallery", "list", "calendar", "timeline"]),
});

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const { layout } = await parseBody(request, body);
  const created = await convertToDatabase(user, pageId, layout);
  await invalidateSidebar();
  return json(created);
});
