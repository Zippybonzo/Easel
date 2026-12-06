import { rateLimited } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { edgeCachedJson } from "@/server/cache/edge";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";

export const GET = route(async (request) => {
  const { user } = await requireWorkspaceContext();
  const query = new URL(request.url).searchParams.get("q") ?? "";
  if (query.length < 3) return json({ places: [] });
  const limit = await rateLimit(`places:${user.id}`, 30, 60);
  if (!limit.ok) throw rateLimited();

  const places = await edgeCachedJson(`places:${query.toLowerCase()}`, 86400, async () => {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=8&q=${encodeURIComponent(query)}`,
      { headers: { "user-agent": "Easel/1.0 (self-hosted workspace)" } },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as any[];
    return data.map((p) => ({
      name: String(p.display_name).split(",")[0],
      address: p.display_name,
      lat: Number(p.lat),
      lng: Number(p.lon),
    }));
  });
  return json({ places });
});
