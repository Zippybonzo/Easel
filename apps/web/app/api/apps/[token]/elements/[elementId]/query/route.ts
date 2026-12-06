import { route } from "@/server/api/handler";
import { elementOp, publishedContext } from "@/server/bases/app-routes";

/** Published app: `query` on one element of the published snapshot. */
export const POST = route(
  async (request, { params }) => {
    const { token, elementId } = await params;
    return elementOp(await publishedContext(token), "query", elementId, request);
  },
  { allowDuringInspect: true },
);
