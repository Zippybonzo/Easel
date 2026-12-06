import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { convertToDatabase } from "@/server/templates/apply";
import { databaseFromTable } from "@/server/templates/from-table";
import { z } from "zod";

const body = z.union([
  // The whole (empty) page becomes a database.
  z.object({
    layout: z.enum(["table", "board", "gallery", "list", "calendar", "timeline"]),
  }),
  // A simple table or a run of lines on the page becomes an inline database inside it.
  z.object({
    table: z.object({
      title: z.string().max(200).default(""),
      columns: z
        .array(z.object({ name: z.string().max(120), type: z.literal("checkbox").optional() }))
        .min(1)
        .max(30),
      rows: z.array(z.array(z.string().max(2000)).max(30)).max(200),
    }),
  }),
]);

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const input = await parseBody(request, body);
  const created =
    "table" in input
      ? await databaseFromTable(user, pageId, { ...input.table, title: input.table.title ?? "" })
      : await convertToDatabase(user, pageId, input.layout);
  await invalidateSidebar();
  return json(created);
});
