import { rateLimited } from "@/lib/errors";
import { frameVerdict } from "@/lib/frame-policy";
import { json, route } from "@/server/api/handler";
import { edgeGetJson, edgePutJson } from "@/server/cache/edge";
import { env } from "@/server/cf";
import { rateLimit } from "@/server/rate-limit";
import { assertPublicHttpUrl } from "@/server/safe-fetch";
import { requireWorkspaceContext } from "@/server/tenancy/context";

type Check = { frameable: boolean | null };

async function probe(raw: string, origin: string): Promise<Check> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    let url = assertPublicHttpUrl(raw);
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(url.href, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": "EaselBot/1.0 (+embed check)", accept: "text/html,*/*" },
      });
      await res.body?.cancel().catch(() => {});
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        url = assertPublicHttpUrl(new URL(location, url).href);
        continue;
      }
      if (res.status >= 400) return { frameable: null };
      return { frameable: frameVerdict(res.headers, origin) === "allowed" };
    }
    return { frameable: null };
  } catch {
    return { frameable: null };
  } finally {
    clearTimeout(timer);
  }
}

export const GET = route(async (request) => {
  const { user } = await requireWorkspaceContext();
  const url = assertPublicHttpUrl(new URL(request.url).searchParams.get("url") ?? "").href;
  const cached = await edgeGetJson<Check>(`frame:${url}`);
  if (cached) return json(cached);
  const limit = await rateLimit(`embed-check:${user.id}`, 60, 60);
  if (!limit.ok) throw rateLimited();
  const result = await probe(url, new URL(env().APP_URL).origin);
  if (result.frameable !== null) await edgePutJson(`frame:${url}`, result, 86400);
  return json(result);
});
