import { OAUTH_STATE_COOKIE, OAUTH_VERIFIER_COOKIE } from "@/server/auth/constants";
import { publicOrigin } from "@/server/auth/origin";
import { requireMail } from "@/server/mail/context";
import { authorizationUrl, googleConfigured } from "@/server/mail/google";
import { sealDesktopState } from "@/server/mail/google-desktop";
import { generateCodeVerifier, generateState } from "arctic";
import { cookies } from "next/headers";

const MAIL_OAUTH_WORKSPACE_COOKIE = "easel_mail_ws";

export async function GET(request: Request) {
  const origin = publicOrigin(request);
  const ctx = await requireMail().catch(() => null);
  if (!ctx) return Response.redirect(`${origin}/login`, 302);
  if (!googleConfigured())
    return Response.redirect(`${origin}/mail?error=google_unconfigured`, 302);
  const verifier = generateCodeVerifier();
  // Easel Desktop finishes this in the system browser (passkeys and saved Google sessions work
  // there; an embedded window can't use them). That browser has none of our cookies, so the
  // state carries who is connecting, sealed, and the app gets the URL back as JSON to open.
  if (new URL(request.url).searchParams.get("desktop") === "1") {
    const state = await sealDesktopState({
      userId: ctx.userId,
      workspaceId: ctx.workspaceId,
      verifier,
    });
    return Response.json({ url: authorizationUrl(origin, state, verifier).toString() });
  }
  const state = generateState();
  const store = await cookies();
  const options = {
    httpOnly: true,
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 600,
  };
  store.set(OAUTH_STATE_COOKIE, state, options);
  store.set(OAUTH_VERIFIER_COOKIE, verifier, options);
  store.set(MAIL_OAUTH_WORKSPACE_COOKIE, ctx.ws.workspace.id, options);
  return Response.redirect(authorizationUrl(origin, state, verifier).toString(), 302);
}
