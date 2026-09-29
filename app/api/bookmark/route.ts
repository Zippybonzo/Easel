import { rateLimited } from "@/lib/errors";
import { httpUrl } from "@/lib/urls";
import { json, route } from "@/server/api/handler";
import { edgeGetJson, edgePutJson } from "@/server/cache/edge";
import { rateLimit } from "@/server/rate-limit";
import { assertPublicHttpUrl, fetchPublicText } from "@/server/safe-fetch";
import { requireWorkspaceContext } from "@/server/tenancy/context";

function resolveImage(raw: string | null, base: string): string {
  if (!raw) return "";
  try {
    return httpUrl(new URL(raw, base).href) ?? "";
  } catch {
    return "";
  }
}

export const GET = route(async (request) => {
  const { user } = await requireWorkspaceContext();
  const url = assertPublicHttpUrl(new URL(request.url).searchParams.get("url") ?? "").href;
  const limit = await rateLimit(`bookmark:${user.id}`, 60, 60);
  if (!limit.ok) throw rateLimited();

  const cached = await edgeGetJson<Record<string, string>>(`og:${url}`);
  if (cached) return json(cached);

  try {
    const res = await fetchPublicText(url, {
      headers: { "user-agent": "EaselBot/1.0 (+bookmark preview)" },
      maxBytes: 200_000,
    });
    const html = /html|xml/i.test(res.contentType) ? res.text : "";
    const meta = (prop: string) =>
      html.match(
        new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i"),
      )?.[1] ?? null;
    const payload = {
      title: meta("og:title") ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? url,
      description: meta("og:description") ?? meta("description") ?? "",
      imageUrl: resolveImage(meta("og:image"), res.url),
      favicon: new URL("/favicon.ico", res.url).toString(),
    };
    await edgePutJson(`og:${url}`, payload, 86400);
    return json(payload);
  } catch {
    return json({ title: url, description: "", imageUrl: "", favicon: "" });
  }
});
