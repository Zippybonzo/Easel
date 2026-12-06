import { notFound } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { bulkDelete } from "@/server/bases/mutations";
import { getRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { requireTable } from "@/server/bases/structure";
import { zRecordId } from "@/server/bases/zod";

export const GET = route(async (_request, { params }) => {
  const { baseId, tableId, recordId } = await params;
  const open = await requireBase(baseId, "read");
  requireTable(open, tableId);
  const [record] = await getRecords(open, tableId, [zRecordId.parse(recordId)]);
  if (!record) throw notFound("Record not found");
  return json({ record });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, tableId, recordId } = await params;
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  await bulkDelete(open, tableId, { ids: [zRecordId.parse(recordId)] });
  return new Response(null, { status: 204 });
});
