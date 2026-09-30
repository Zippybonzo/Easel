import { forbidden } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { requireAuth } from "@/server/auth/current-user";
import { credentialFor, removePassword, setPassword, verifyPassword } from "@/server/auth/password";
import { db } from "@/server/db/client";
import { userCredentials } from "@/server/db/schema";
import { rateLimit } from "@/server/rate-limit";
import { eq } from "drizzle-orm";
import { z } from "zod";

async function requireOwnAccount() {
  const auth = await requireAuth();
  if (auth.tokenWorkspaceId || auth.user.inspect) throw forbidden();
  return auth;
}

export const GET = route(async () => {
  const auth = await requireOwnAccount();
  return json({ credential: await credentialFor(auth.user.id) });
});

export const PUT = route(async (request) => {
  const auth = await requireOwnAccount();
  const body = await parseBody(
    request,
    z.object({
      login: z.string().max(64),
      password: z.string().max(256),
      currentPassword: z.string().max(256).optional(),
    }),
  );
  await setPassword({ userId: auth.user.id, ...body });
  return json({ credential: await credentialFor(auth.user.id) });
});

export const DELETE = route(async (request) => {
  const auth = await requireOwnAccount();
  const { currentPassword } = await parseBody(
    request,
    z.object({ currentPassword: z.string().max(256) }),
  );
  const limit = await rateLimit(`pwchange:${auth.user.id}`, 10, 15 * 60, { durable: true });
  if (!limit.ok) throw forbidden("Too many attempts. Try again later.");
  const row = await db().query.userCredentials.findFirst({
    where: eq(userCredentials.userId, auth.user.id),
  });
  if (!row || !(await verifyPassword(currentPassword, row.passwordHash)))
    throw forbidden("Your current password is not correct");
  await removePassword(auth.user.id);
  return json({ credential: null });
});
