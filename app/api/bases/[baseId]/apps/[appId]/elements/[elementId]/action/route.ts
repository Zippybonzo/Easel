import { route } from "@/server/api/handler";
import { elementOp, previewContext } from "@/server/bases/app-routes";

/** Builder preview: `action` on one element of the app's draft, for people who can open the base. */
export const POST = route(async (request, { params }) => {
  const { baseId, appId, elementId } = await params;
  return elementOp(await previewContext(baseId, appId), "action", elementId, request);
});
