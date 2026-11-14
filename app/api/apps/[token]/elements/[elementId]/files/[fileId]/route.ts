import { route } from "@/server/api/handler";
import { elementFile, publishedContext } from "@/server/bases/app-routes";

/** Published app: a file attached to a record, in a field the element shows (`?r=<record>`). */
export const GET = route(async (request, { params }) => {
  const { token, elementId, fileId } = await params;
  return elementFile(await publishedContext(token), elementId, fileId, request);
});
