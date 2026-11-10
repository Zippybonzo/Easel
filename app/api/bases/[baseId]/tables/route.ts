import { json, route } from "@/server/api/handler";
import { requireBase, touchBase } from "@/server/bases/registry";
import { createTable } from "@/server/bases/structure";
import { readBody } from "@/server/bases/zod";
import { zFieldType } from "@/server/bases/zod";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      name: z.string().trim().max(120).default("Untitled table"),
      primaryName: z.string().trim().max(120).optional(),
      primaryType: zFieldType.optional(),
    }),
  );
  const created = await createTable(open, input);
  await touchBase(open.base);
  return json({ ...created, schema: open.schema }, { status: 201 });
});
