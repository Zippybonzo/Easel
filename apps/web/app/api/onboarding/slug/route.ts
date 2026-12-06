import { json, parseQuery, requireAuthContext, route } from "@/server/api/handler";
import { checkSlug } from "@/server/tenancy/requests";
import { z } from "zod";

/** Whether an address is free, for the request form's live check. */
export const GET = route(async (request) => {
  await requireAuthContext();
  const { slug } = parseQuery(request, z.object({ slug: z.string().max(60) }));
  return json(await checkSlug(slug));
});
