import { badRequest, rateLimited } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { env } from "@/server/cf";
import { rateLimit } from "@/server/kv";
import { enqueue } from "@/server/queue/producer";

export const GET = route(async (request) => {
  const { user } = await requireAuthContext();
  const url = new URL(request.url).searchParams.get("url");
  if (!url || !/^https?:\/\//.test(url)) throw badRequest("Expected an http(s) URL");
  const limit = await rateLimit(`bookmark:${user.id}`, 60, 60);
  if (!limit.ok) throw rateLimited();

  const cached = (await env().CACHE.get(`og:${url}`, "json")) as Record<string, string> | null;
  if (cached) return json(cached);

  try {
    const res = await fetch(url, {
      headers: { "user-agent": "EaselBot/1.0 (+bookmark preview)" },
      redirect: "follow",
    });
    const html = (await res.text()).slice(0, 200_000);
    const meta = (prop: string) =>
      html.match(
        new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i"),
      )?.[1] ?? null;
    const payload = {
      title: meta("og:title") ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? url,
      description: meta("og:description") ?? meta("description") ?? "",
      imageUrl: meta("og:image") ?? "",
      favicon: new URL("/favicon.ico", url).toString(),
    };
    await env().CACHE.put(`og:${url}`, JSON.stringify(payload), { expirationTtl: 86400 });
    return json(payload);
  } catch {
    return json({ title: url, description: "", imageUrl: "", favicon: "" });
  }
});
