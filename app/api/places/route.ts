import { rateLimited } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { env } from "@/server/cf";
import { rateLimit } from "@/server/kv";

export const GET = route(async (request) => {
  const { user } = await requireAuthContext();
  const query = new URL(request.url).searchParams.get("q") ?? "";
  if (query.length < 3) return json({ places: [] });
  const limit = await rateLimit(`places:${user.id}`, 30, 60);
  if (!limit.ok) throw rateLimited();

  const key = `places:${query.toLowerCase()}`;
  const cached = await env().CACHE.get(key, "json");
  if (cached) return json({ places: cached });

  const res = await fetch(
    `https://nominatim.openstreetmap.org/search?format=json&limit=8&q=${encodeURIComponent(query)}`,
    { headers: { "user-agent": "Easel/1.0 (self-hosted workspace)" } },
  );
  if (!res.ok) return json({ places: [] });
  const data = (await res.json()) as any[];
  const places = data.map((p) => ({
    name: String(p.display_name).split(",")[0],
    address: p.display_name,
    lat: Number(p.lat),
    lng: Number(p.lon),
  }));
  await env().CACHE.put(key, JSON.stringify(places), { expirationTtl: 86400 });
  return json({ places });
});
