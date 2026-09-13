import { json, requireAuthContext, route } from "@/server/api/handler";
import { optionUsageCount } from "@/server/db/queries/properties";

export const GET = route(async (_request, { params }) => {
  const { propertyId, optionId } = await params;
  await requireAuthContext();
  return json({ count: await optionUsageCount(propertyId, optionId) });
});
