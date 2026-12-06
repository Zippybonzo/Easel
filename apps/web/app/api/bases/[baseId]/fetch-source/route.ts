import { rateLimited } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { fetchSourceRows } from "@/server/bases/connectors/sources";
import { requireBase } from "@/server/bases/registry";
import { readBody } from "@/server/bases/zod";
import { rateLimit } from "@/server/rate-limit";
import { z } from "zod";

/** Fetches a Google Sheet, CSV or JSON URL for the import preview (SSRF-guarded, capped). */
export const POST = route(async (request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "edit");
  if (!(await rateLimit(`base-source:${open.userId}`, 20, 60)).ok) throw rateLimited();
  const input = await readBody(
    request,
    z.object({ kind: z.enum(["gsheet", "csv_url", "json_url"]), url: z.string().min(8).max(2000) }),
  );
  const rows = await fetchSourceRows(input.kind, input.url);
  return json({ rows });
});
