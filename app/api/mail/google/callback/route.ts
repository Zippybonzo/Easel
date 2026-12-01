import { OAUTH_STATE_COOKIE, OAUTH_VERIFIER_COOKIE } from "@/server/auth/constants";
import { publicOrigin } from "@/server/auth/origin";
import { connectGmail } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { exchangeCode } from "@/server/mail/google";
import { startBackfill, syncAccount } from "@/server/mail/sync";
import { cookies } from "next/headers";

const WORKSPACE_COOKIE = "easel_mail_ws";

export async function GET(request: Request) {
  const origin = publicOrigin(request);
  const url = new URL(request.url);
  const store = await cookies();
  const state = store.get(OAUTH_STATE_COOKIE)?.value;
  const verifier = store.get(OAUTH_VERIFIER_COOKIE)?.value;
  const workspaceId = store.get(WORKSPACE_COOKIE)?.value;
  for (const name of [OAUTH_STATE_COOKIE, OAUTH_VERIFIER_COOKIE, WORKSPACE_COOKIE])
    store.delete(name);

  const ctx = await requireMail({ workspaceId }).catch(() => null);
  if (!ctx) return Response.redirect(`${origin}/login`, 302);
  const back = (query: string) => Response.redirect(`${origin}/mail?${query}`, 302);

  const code = url.searchParams.get("code");
  if (url.searchParams.get("error")) return back("error=google_denied");
  if (!code || !state || state !== url.searchParams.get("state") || !verifier)
    return back("error=google_state");
  try {
    const result = await exchangeCode(origin, code, verifier);
    const account = await connectGmail(ctx, {
      sub: result.identity.sub,
      email: result.identity.email,
      name: result.identity.name,
      accessToken: result.accessToken,
      accessExpiresAt: result.accessExpiresAt,
      refreshToken: result.refreshToken,
    });
    // The first pass runs now so the inbox is full by the time the page loads.
    await syncAccount(account).catch(() => 0);
    // Then the rest of the mailbox, page by page in the background.
    await startBackfill(account).catch(() => false);
    return back(`connected=${encodeURIComponent(account.address)}`);
  } catch (e) {
    console.error("gmail connect failed", (e as Error)?.message);
    return back("error=google_failed");
  }
}
