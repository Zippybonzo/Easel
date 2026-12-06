import {
  DISCORD_SCOPES,
  OAUTH_REDIRECT_COOKIE,
  OAUTH_STATE_COOKIE,
  OAUTH_VERIFIER_COOKIE,
} from "@/server/auth/constants";
import { discordClient } from "@/server/auth/discord";
import { publicOrigin } from "@/server/auth/origin";
import { generateCodeVerifier, generateState } from "arctic";
import { cookies } from "next/headers";

export async function GET(request: Request) {
  const state = generateState();
  const codeVerifier = generateCodeVerifier();
  const url = discordClient(publicOrigin(request)).createAuthorizationURL(
    state,
    codeVerifier,
    DISCORD_SCOPES,
  );

  const store = await cookies();
  const secure = new URL(request.url).protocol === "https:";
  const options = { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: 600 };
  store.set(OAUTH_STATE_COOKIE, state, options);
  store.set(OAUTH_VERIFIER_COOKIE, codeVerifier, options);
  const redirect = new URL(request.url).searchParams.get("redirect");
  if (redirect?.startsWith("/")) store.set(OAUTH_REDIRECT_COOKIE, redirect, options);

  return Response.redirect(url.toString(), 302);
}
