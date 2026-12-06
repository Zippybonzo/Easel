import { json, requireAuthContext, route } from "@/server/api/handler";
import { discardUntouchedPage } from "@/server/db/queries/discard";

/**
 * Sent by the page view when its creator leaves a page they just made. The server decides
 * whether the page was ever used (see `discardUntouchedPage`); a used page is left alone and the
 * answer says why. Never an error for "not discarded": the client has nothing to do either way.
 */
export const POST = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  return json(await discardUntouchedPage(user, pageId));
});
