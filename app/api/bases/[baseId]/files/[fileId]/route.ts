import { route } from "@/server/api/handler";
import { serveBaseFile } from "@/server/bases/files";
import { requireBase } from "@/server/bases/registry";

/** Serves an attachment to anyone who can read the base (see `serveBaseFile`). */
export const GET = route(async (request, { params }) => {
  const { baseId, fileId } = await params;
  return serveBaseFile(await requireBase(baseId, "read"), fileId, request);
});
