import { json, route } from "@/server/api/handler";
import { INSPECT_COOKIE, SESSION_COOKIE } from "@/server/auth/constants";
import { getAuth } from "@/server/auth/current-user";
import { invalidateSession } from "@/server/auth/session";
import { cookies } from "next/headers";

export const POST = route(async () => {
  const store = await cookies();
  const sessionId =
    (await getAuth().catch(() => null))?.sessionId ?? store.get(SESSION_COOKIE)?.value;
  if (sessionId) await invalidateSession(sessionId).catch(() => {});
  store.delete(SESSION_COOKIE);
  store.delete(INSPECT_COOKIE);
  return json({ ok: true });
});
