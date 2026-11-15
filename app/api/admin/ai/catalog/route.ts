import { getCatalog, refreshCatalog } from "@/server/ai/catalog";
import { json, route } from "@/server/api/handler";
import { requirePlatformAdmin } from "@/server/tenancy/platform";

/**
 * The slim catalog (about 150 KB) for the console's model browser, which does all of its
 * searching in the browser. Private (it is behind sign-in), cacheable for a few minutes, and
 * revalidated by the fetch time so a reopened browser costs a 304 and no body.
 */
const HEADERS = { "cache-control": "private, max-age=300, stale-while-revalidate=3600" };

export const GET = route(async (request) => {
  await requirePlatformAdmin();
  const catalog = await getCatalog();
  const etag = `W/"${catalog.fetchedAt}"`;
  if (request.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers: { ...HEADERS, etag } });
  return json(catalog, { headers: { ...HEADERS, etag } });
});

export const POST = route(async () => {
  await requirePlatformAdmin();
  const catalog = await refreshCatalog();
  return json(catalog, { headers: { "cache-control": "private, no-store" } });
});
