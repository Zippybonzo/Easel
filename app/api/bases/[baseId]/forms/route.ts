import { json, route } from "@/server/api/handler";
import { createForm, listForms } from "@/server/bases/forms";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { zUlid } from "@/server/bases/zod";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "read");
  return json({ forms: await listForms(open) });
});

export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({ tableId: zUlid, name: z.string().max(120).optional() }),
  );
  return json({ form: await createForm(open, input.tableId, input.name) }, { status: 201 });
});
