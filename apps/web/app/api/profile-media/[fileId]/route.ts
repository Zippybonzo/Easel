import { notFound } from "@/lib/errors";
import { route } from "@/server/api/handler";
import { requireAuth } from "@/server/auth/current-user";
import { env } from "@/server/cf";
import { profileMediaFor } from "@/server/profiles";

/**
 * A profile picture or banner uploaded to a workspace. Readable by that workspace's active
 * members while it is in use on a profile. File ids are random and never reused, so the bytes
 * behind an address never change and the browser can keep them (a moving picture keeps moving).
 */
export const GET = route(
  async (_request, { params }) => {
    const auth = await requireAuth();
    const { fileId } = await params;
    if (!/^[0-9A-Za-z_-]{1,40}$/.test(fileId)) throw notFound();
    const media = await profileMediaFor(fileId, auth.user.id);
    if (!media) throw notFound();
    const object = await env().FILES.get(media.key);
    if (!object) throw notFound();
    return new Response(object.body, {
      headers: {
        "content-type": media.mime,
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  },
  { allowDuringInspect: true },
);
