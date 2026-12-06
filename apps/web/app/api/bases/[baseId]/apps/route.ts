import { json, route } from "@/server/api/handler";
import { createApp, listApps } from "@/server/bases/apps";
import { requireBase } from "@/server/bases/registry";
import { readBody, zUlid } from "@/server/bases/zod";
import { z } from "zod";

/** A base's apps and every app's pages. */
export const GET = route(async (_request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "read");
  return json(await listApps(open));
});

export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "manage");
  const input = await readBody(
    request,
    z.object({
      name: z.string().max(120).optional(),
      starter: z
        .object({
          kind: z.enum(["table", "portal", "dashboard", "blank"]),
          tableId: zUlid.nullable().optional(),
        })
        .optional(),
    }),
  );
  return json(await createApp(open, input), { status: 201 });
});
