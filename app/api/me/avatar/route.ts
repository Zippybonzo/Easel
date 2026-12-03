import { badRequest, forbidden } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { AVATAR_MAX_BYTES, clearAvatar, setAvatar } from "@/server/auth/avatar";
import { requireAuth } from "@/server/auth/current-user";
import { rateLimit } from "@/server/rate-limit";

async function requireOwnAccount() {
  const auth = await requireAuth();
  if (auth.tokenWorkspaceId || auth.user.inspect) throw forbidden();
  return auth;
}

/** Your profile picture, as the picture's bytes (the browser has already cropped it). */
export const PUT = route(async (request) => {
  const auth = await requireOwnAccount();
  const limit = await rateLimit(`avatar:${auth.user.id}`, 20, 60 * 60);
  if (!limit.ok) throw badRequest("You’ve changed your picture a lot just now. Try again later.");
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > AVATAR_MAX_BYTES) throw badRequest("That picture is too large");
  const bytes = new Uint8Array(await request.arrayBuffer());
  const avatarUrl = await setAvatar(auth.user, bytes, request.headers.get("content-type"));
  return json({ avatarUrl });
});

export const DELETE = route(async () => {
  const auth = await requireOwnAccount();
  await clearAvatar(auth.user);
  return json({ avatarUrl: null });
});
