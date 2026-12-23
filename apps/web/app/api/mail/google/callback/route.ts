import { OAUTH_STATE_COOKIE, OAUTH_VERIFIER_COOKIE } from "@/server/auth/constants";
import { publicOrigin } from "@/server/auth/origin";
import { connectGmail } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { exchangeCode } from "@/server/mail/google";
import { openDesktopState } from "@/server/mail/google-desktop";
import { startBackfill, syncAccount } from "@/server/mail/sync";
import { cookies } from "next/headers";

const WORKSPACE_COOKIE = "easel_mail_ws";

/** The system-browser half of the desktop flow: no cookies, the sealed state says who. */
async function finishDesktop(
  origin: string,
  url: URL,
  state: { userId: string; workspaceId: string; verifier: string },
): Promise<Response> {
  const code = url.searchParams.get("code");
  let query: string;
  if (url.searchParams.get("error")) query = "error=google_denied";
  else if (!code) query = "error=google_state";
  else {
    try {
      const result = await exchangeCode(origin, code, state.verifier);
      const ctx = { userId: state.userId, workspaceId: state.workspaceId };
      const account = await connectGmail(ctx, {
        sub: result.identity.sub,
        email: result.identity.email,
        name: result.identity.name,
        accessToken: result.accessToken,
        accessExpiresAt: result.accessExpiresAt,
        refreshToken: result.refreshToken,
      });
      await syncAccount(account).catch(() => 0);
      await startBackfill(account).catch(() => false);
      query = `connected=${encodeURIComponent(account.address)}`;
    } catch (e) {
      console.error("gmail connect failed", (e as Error)?.message);
      query = "error=google_failed";
    }
  }
  const link = `easel://open?path=${encodeURIComponent(`/mail?${query}`)}`;
  const failed = query.startsWith("error=");
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Easel</title>
<body style="font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center">
<div><h1 style="font-size:20px">${failed ? "Couldn’t connect Gmail" : "Gmail connected"}</h1>
<p>You can close this tab and go back to Easel.</p>
<p><a href="${link}">Open Easel</a></p></div>
<script>location.href=${JSON.stringify(link)}</script>`;
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function GET(request: Request) {
  const origin = publicOrigin(request);
  const url = new URL(request.url);
  const desktop = await openDesktopState(url.searchParams.get("state"));
  if (desktop) return finishDesktop(origin, url, desktop);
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
