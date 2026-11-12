import { json, route } from "@/server/api/handler";
import { runBaseQuery } from "@/server/bases/query";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { zQuerySpec } from "@/server/bases/zod-query";
import { z } from "zod";

/**
 * Reads one table, optionally matched against another on up to three keys, and returns a
 * page of records with their match plus counts over the whole scope. Reading is all it does.
 */
export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "read");
  const input = await readBody(
    request,
    z.object({
      spec: zQuerySpec,
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(500).default(100),
    }),
  );
  return json(await runBaseQuery(open, input.spec, { offset: input.offset, limit: input.limit }));
});
