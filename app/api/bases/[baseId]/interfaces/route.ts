import { json, route } from "@/server/api/handler";
import { createInterface, listInterfaces } from "@/server/bases/interfaces";
import { requireBase } from "@/server/bases/registry";
import { readBody, zUlid } from "@/server/bases/zod";
import { zLayout } from "@/server/bases/zod-interfaces";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "read");
  return json({ interfaces: await listInterfaces(open) });
});

export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      name: z.string().max(120).default("Untitled page"),
      layout: zLayout.default({ elements: [] }),
      appId: zUlid.nullable().optional(),
    }),
  );
  return json(
    { interface: await createInterface(open, input.name, input.layout, { appId: input.appId }) },
    { status: 201 },
  );
});
