import { route } from "@/server/api/handler";
import { elementFile, previewContext } from "@/server/bases/app-routes";

/** Builder preview: a file attached to a record, in a field the element shows (`?r=<record>`). */
export const GET = route(async (request, { params }) => {
  const { baseId, appId, elementId, fileId } = await params;
  return elementFile(await previewContext(baseId, appId), elementId, fileId, request);
});
