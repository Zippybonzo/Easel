import { clientIp } from "@/server/api/handler";
import { serveFeed } from "@/server/calendar/feeds";
import { hashFeedToken, tokenFromSegment } from "@/server/calendar/tokens";
import { rateLimit } from "@/server/rate-limit";

const TOKEN_LIMIT = 120;
const MISS_LIMIT = 30;

const notFoundResponse = () =>
  new Response("Not found", {
    status: 404,
    headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  });

const tooMany = () =>
  new Response("Too many requests", {
    status: 429,
    headers: { "retry-after": "3600", "cache-control": "no-store" },
  });

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: segment } = await params;
  const token = tokenFromSegment(segment);
  const ip = (await clientIp()) ?? "unknown";
  if (!token) {
    if (!(await rateLimit(`ics-miss:${ip}`, MISS_LIMIT, 60)).ok) return tooMany();
    return notFoundResponse();
  }
  const limited = await rateLimit(`ics:${await hashFeedToken(token)}`, TOKEN_LIMIT, 3600);
  if (!limited.ok) return tooMany();
  try {
    const feed = await serveFeed(token);
    if (!feed) {
      if (!(await rateLimit(`ics-miss:${ip}`, MISS_LIMIT, 60)).ok) return tooMany();
      return notFoundResponse();
    }
    return new Response(feed.body, {
      headers: {
        "content-type": "text/calendar; charset=utf-8",
        "content-disposition": 'inline; filename="calendar.ics"',
        "cache-control": feed.kind === "public" ? "public, max-age=900" : "private, max-age=300",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    console.error("ics error", error);
    return new Response("Something went wrong", {
      status: 500,
      headers: { "cache-control": "no-store" },
    });
  }
}
