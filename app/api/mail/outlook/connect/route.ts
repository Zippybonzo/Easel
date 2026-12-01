import { OAUTH_STATE_COOKIE, OAUTH_VERIFIER_COOKIE } from "@/server/auth/constants";
import { publicOrigin } from "@/server/auth/origin";
import { requireMail } from "@/server/mail/context";
import { outlookAuthorizationUrl, outlookConfigured } from "@/server/mail/providers/outlook";
import { generateCodeVerifier, generateState } from "arctic";
import { cookies } from "next/headers";

const MAIL_OAUTH_WORKSPACE_COOKIE = "easel_mail_ws";

export async function GET(request: Request) {
  const origin = publicOrigin(request);
  const ctx = await requireMail().catch(() => null);
  if (!ctx) return Response.redirect(`${origin}/login`, 302);
  if (!outlookConfigured())
    return Response.redirect(
      `${origin}/w/${ctx.ws.workspace.slug}/mail?error=outlook_unconfigured`,
      302,
    );
  const state = generateState();
  const verifier = generateCodeVerifier();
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
  return Response.redirect(outlookAuthorizationUrl(origin, state, verifier).toString(), 302);
}
