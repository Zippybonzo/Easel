import { notFound } from "@/lib/errors";
import { route } from "@/server/api/handler";
import { avatarKey } from "@/server/auth/avatar";
import { requireAuth } from "@/server/auth/current-user";
import { env } from "@/server/cf";

/**
 * A profile picture uploaded in Easel (see server/auth/avatar). Anyone signed in may see one,
 * as with a Discord picture. The address names the content, so browsers keep it for good.
 */
export const GET = route(
  async (_request, { params }) => {
    await requireAuth();
    const { userId, key } = await params;
    if (!/^[0-9A-Za-z]{1,40}$/.test(userId) || !/^[0-9a-f]{16,64}$/.test(key)) throw notFound();
    const object = await env().FILES.get(avatarKey(userId, key));
    if (!object) throw notFound();
    return new Response(object.body, {
      headers: {
        "content-type": object.httpMetadata?.contentType ?? "image/webp",
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'",
      },
    });
  },
  { allowDuringInspect: true },
);
