import type { BaseBundle } from "@/bases/types";
import { json, route } from "@/server/api/handler";
import { requireBase, toSummary } from "@/server/bases/registry";

/** The base's structure; renaming, moving, sharing and trashing go through its page. */
export const GET = route(async (_request, { params }) => {
  const { baseId } = await params;
  const open = await requireBase(baseId, "read");
  const bundle: BaseBundle = {
    base: toSummary(open.base),
    access: open.access,
    tables: open.schema.tables,
    fields: open.schema.fields,
    views: open.schema.views,
  };
  return json(bundle);
});
