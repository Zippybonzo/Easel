import { forbidden, rateLimited } from "@/lib/errors";
import { AVAILABILITIES, STATUS_TEXT_MAX } from "@/lib/profile";
import { json, parseBody, route } from "@/server/api/handler";
import { requireAuth } from "@/server/auth/current-user";
import { setStatus } from "@/server/profiles";
import { rateLimit } from "@/server/rate-limit";
import { z } from "zod";

async function requireOwnAccount() {
  const auth = await requireAuth();
  if (auth.tokenWorkspaceId || auth.user.inspect) throw forbidden();
  return auth;
}

/** Your status, shown beside your name in every workspace until it clears. */
export const PUT = route(async (request) => {
  const auth = await requireOwnAccount();
  const limit = await rateLimit(`status:${auth.user.id}`, 120, 60 * 60);
  if (!limit.ok) throw rateLimited("You’ve changed your status a lot just now. Try again later.");
  const body = await parseBody(
    request,
    z.object({
      emoji: z.string().max(24).nullable().optional(),
      text: z
        .string()
        .max(STATUS_TEXT_MAX * 4)
        .nullable()
        .optional(),
      expiresAt: z.string().max(40).nullable().optional(),
      mode: z.enum(AVAILABILITIES).optional(),
    }),
  );
  return json({ status: await setStatus(auth.user.id, body) });
});

export const DELETE = route(async () => {
  const auth = await requireOwnAccount();
  await setStatus(auth.user.id, {});
  return json({ status: null });
});
