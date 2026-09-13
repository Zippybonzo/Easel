import { json, requireAuthContext, route } from "@/server/api/handler";
import { SESSION_COOKIE } from "@/server/auth/constants";
import { invalidateSession } from "@/server/auth/session";
import { cookies } from "next/headers";

export const POST = route(async () => {
  const auth = await requireAuthContext();
  if (auth.sessionId) await invalidateSession(auth.sessionId);
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  return json({ ok: true });
});
