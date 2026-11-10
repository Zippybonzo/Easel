import { json, route } from "@/server/api/handler";
import { deleteInterface, getInterface, updateInterface } from "@/server/bases/interfaces";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { zLayout } from "@/server/bases/zod-interfaces";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { baseId, interfaceId } = await params;
  const open = await requireBase(baseId, "read");
  return json({ interface: await getInterface(open, interfaceId) });
});

export const PATCH = route(async (request, { params }) => {
  const { baseId, interfaceId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      name: z.string().max(120).optional(),
      layout: zLayout.optional(),
      position: z.number().finite().optional(),
    }),
  );
  return json({ interface: await updateInterface(open, interfaceId, input) });
});

export const DELETE = route(async (_request, { params }) => {
  const { baseId, interfaceId } = await params;
  const open = await requireBase(baseId, "manage");
  await deleteInterface(open, interfaceId);
  return new Response(null, { status: 204 });
});
