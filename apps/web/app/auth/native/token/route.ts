import { badRequest, forbidden } from "@/lib/errors";
import { clientIp, json, parseBody, route } from "@/server/api/handler";
import { redeemNativeCode } from "@/server/auth/native";
import { createSession } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

const body = z.object({ code: z.string().min(1).max(2048), verifier: z.string().max(128) });

/** Trades the code Easel Phoenix got from the browser for a session of its own. */
export const POST = route(async (request) => {
  const { code, verifier } = await parseBody(request, body);
  const userId = await redeemNativeCode(code, verifier);
  if (!userId) throw badRequest("That sign-in attempt expired. Try again.");
  const user = await db().query.users.findFirst({ where: eq(users.id, userId) });
  if (!user || user.bannedAt) throw forbidden("This account can’t sign in to Easel.");
  const session = await createSession(user.id, {
    ip: await clientIp(),
    ua: request.headers.get("user-agent"),
  });
  return json({ session: session.id, expiresAt: session.expiresAt });
});
