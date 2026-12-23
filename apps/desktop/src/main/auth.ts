import { net, BrowserWindow, shell } from "electron";
import type { ChromeUser, SignInError } from "../shared/ipc";
import { type MeResponse, userFromMe } from "./me";
import { configureSession, wipeSession } from "./session";
import { isAuthPath, pathOnServer } from "./urls";

/** The server's own messages for each sign-in error code (app/(auth)/login/page.tsx). */
const ERRORS: Record<string, SignInError> = {
  guild: {
    title: "You are not in this workspace yet",
    message:
      "Join the workspace’s Discord server and sign in again, or ask an admin for an invite link.",
  },
  state: { title: "Sign-in expired", message: "That sign-in attempt expired. Try again." },
  token: { title: "Sign-in failed", message: "Discord didn’t accept the sign-in. Try again." },
  role: {
    title: "You need a server role",
    message:
      "Your Discord server hasn’t given you a role with access to Easel. Ask a server admin.",
  },
  banned: {
    title: "Access removed",
    message: "This account can’t sign in to Easel. If that’s a mistake, ask a workspace admin.",
  },
  password: {
    title: "Wrong username or password",
    message: "Check both and try again. Accounts lock for 15 minutes after five failed attempts.",
  },
  locked: {
    title: "Account temporarily locked",
    message: "Too many failed attempts. Wait 15 minutes, or sign in with Discord.",
  },
  rate: { title: "Too many attempts", message: "Wait a few minutes, then try again." },
  guilds: {
    title: "Couldn’t read your servers",
    message: "Discord didn’t return your server list. Try again.",
  },
  profile: {
    title: "Couldn’t read your Discord profile",
    message: "Discord didn’t return your profile. Try again.",
  },
};

const UNKNOWN: SignInError = {
  title: "Sign-in failed",
  message: "Something went wrong signing in. Try again.",
};

export const CANCELLED: SignInError = { title: "", message: "" };

export const errorFor = (code: string | null): SignInError => (code && ERRORS[code]) || UNKNOWN;

export type Probe =
  | { kind: "signed-in"; user: ChromeUser }
  | { kind: "signed-out" }
  | { kind: "not-easel" }
  | { kind: "unreachable"; detail: string };

async function fetchWithTimeout(
  partition: string,
  url: string,
  init: RequestInit = {},
  ms = 12_000,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await configureSession(partition).fetch(url, {
      ...init,
      signal: controller.signal,
      credentials: "include",
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks the server who we are. `/api/me` answers `{ user: null }` to a stranger and the person
 * to anyone signed in, so one request tells an Easel server from anything else and signed in
 * from signed out.
 */
export async function probe(origin: string, partition: string): Promise<Probe> {
  let response: Response;
  try {
    response = await fetchWithTimeout(partition, `${origin}/api/me`, {
      headers: { accept: "application/json" },
    });
  } catch (error) {
    return { kind: "unreachable", detail: (error as Error).message };
  }
  // A proxy, a restart or a maintenance page answers with a 5xx (or asks us to back off): the
  // server is there, just not answering. That is not a stranger, and not a reason to sign out.
  if (response.status >= 500 || response.status === 408 || response.status === 429)
    return { kind: "unreachable", detail: `HTTP ${response.status}` };
  const body = (await response.json().catch(() => null)) as MeResponse | null;
  if (!body || !("user" in body)) return { kind: "not-easel" };
  if (!body.user) return { kind: "signed-out" };
  return { kind: "signed-in", user: userFromMe(body) };
}

/**
 * An image on the account's server, fetched with its session, as a data: URL the web's pages
 * can draw (they're signed in as someone else, or to another server). Small pictures only.
 */
export async function pictureDataUrl(partition: string, url: string): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(partition, url, {}, 8_000);
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !/^image\/(png|jpeg|gif|webp|avif)\b/.test(type)) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 256 * 1024) return null;
    return `data:${type.split(";")[0]};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * Posts the same form the server's sign-in page does. The session cookie it sets lands in the
 * shared session, so every tab is signed in from then on.
 */
export async function signInWithPassword(
  origin: string,
  partition: string,
  login: string,
  password: string,
): Promise<{ ok: true } | { ok: false; error: SignInError }> {
  const body = new URLSearchParams({ login, password, redirect: "/" }).toString();
  const answer = await postForm(`${origin}/auth/password`, origin, partition, body).catch(
    () => null,
  );
  if (!answer)
    return {
      ok: false,
      error: {
        title: "Couldn’t reach the server",
        message: "Check your connection and try again.",
      },
    };
  if (answer.location.includes("/login")) {
    const code = new URL(answer.location, origin).searchParams.get("error");
    return { ok: false, error: errorFor(code) };
  }
  if (answer.status >= 400) return { ok: false, error: UNKNOWN };
  const who = await probe(origin, partition);
  return who.kind === "signed-in" ? { ok: true } : { ok: false, error: UNKNOWN };
}

/**
 * Posts a form and reports where the server sends us, without following it. (`fetch` with
 * `redirect: "manual"` rejects in Electron's main process instead of answering the 303.) Any
 * cookie the answer sets lands in the shared session.
 */
function postForm(
  url: string,
  origin: string,
  partition: string,
  body: string,
): Promise<{ status: number; location: string }> {
  return new Promise((resolve, reject) => {
    const request = net.request({
      url,
      method: "POST",
      session: configureSession(partition),
      useSessionCookies: true,
      redirect: "manual",
    });
    const timer = setTimeout(() => {
      request.abort();
      reject(new Error("timed out"));
    }, 10_000);
    const done = (status: number, location: string) => {
      clearTimeout(timer);
      resolve({ status, location });
    };
    request.setHeader("content-type", "application/x-www-form-urlencoded");
    request.setHeader("origin", origin);
    request.on("redirect", (status, _method, redirectUrl) => {
      done(status, redirectUrl);
      request.abort();
    });
    request.on("response", (response) => {
      done(response.statusCode, String(response.headers.location ?? ""));
      response.on("data", () => {});
    });
    request.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    request.end(body);
  });
}

/**
 * Discord (and invite links) happen in a small window of their own, on the shared session: the
 * server does the OAuth round trip as it does in a browser, and the window closes itself once
 * it lands back inside Easel.
 */
export function signInInWindow(
  parent: BrowserWindow,
  origin: string,
  partition: string,
  path: string,
): Promise<{ ok: true } | { ok: false; error: SignInError }> {
  return new Promise((resolve) => {
    const popup = new BrowserWindow({
      parent,
      width: 520,
      height: 760,
      minWidth: 400,
      minHeight: 560,
      show: false,
      title: "Sign in to Easel",
      autoHideMenuBar: true,
      backgroundColor: "#ffffff",
      webPreferences: { partition, sandbox: true, contextIsolation: true },
    });
    configureSession(partition);
    let settled = false;
    const finish = (result: { ok: true } | { ok: false; error: SignInError }) => {
      if (settled) return;
      settled = true;
      resolve(result);
      if (!popup.isDestroyed()) popup.destroy();
    };

    const check = (url: string) => {
      const where = pathOnServer(url, origin);
      if (where === null) return;
      if (where.startsWith("/login")) {
        const code = new URL(url).searchParams.get("error");
        if (code) finish({ ok: false, error: errorFor(code) });
        return;
      }
      if (!isAuthPath(where)) finish({ ok: true });
    };

    popup.webContents.on("will-redirect", (_event, url) => check(url));
    popup.webContents.on("did-navigate", (_event, url) => check(url));
    popup.webContents.on("did-navigate-in-page", (_event, url) => check(url));
    popup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    popup.on("closed", () => finish({ ok: false, error: CANCELLED }));
    popup.once("ready-to-show", () => popup.show());
    popup.loadURL(`${origin}${path}`).catch(() => {
      finish({
        ok: false,
        error: {
          title: "Couldn’t reach the server",
          message: "Check your connection and try again.",
        },
      });
    });
  });
}

/**
 * Ends one account's session on the server (if it answers) and wipes everything it left here.
 * If the server was unreachable its session is still valid there, so the cookies and local data
 * go regardless: signing out always signs out.
 */
export async function signOut(origin: string, partition: string): Promise<void> {
  await fetchWithTimeout(partition, `${origin}/api/auth/logout`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: "{}",
  }).catch(() => {});
  // The next account on this machine gets none of this one's local data either: its own session
  // partition goes whole (cookies, the page's storage, databases, caches, service workers).
  await wipeSession(partition);
}

/** Path of the server's "Connect with Google" (Mail) link. */
export const GOOGLE_CONNECT_PATH = "/api/mail/google/connect";

/**
 * Connects Gmail in the system browser. An embedded window can't use passkeys or the browser's
 * Google sessions (and Google refuses some embedded sign-ins), so the server hands us the
 * Google URL (state sealed, since that browser has no Easel cookies) and the round trip ends at
 * `easel://open?path=/mail?connected=…`, which brings the app back to Mail.
 */
export async function connectGoogleInBrowser(
  origin: string,
  partition: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await fetchWithTimeout(
      partition,
      `${origin}${GOOGLE_CONNECT_PATH}?desktop=1`,
      { headers: { accept: "application/json" }, redirect: "manual" },
    );
    if (!response.ok) {
      return {
        ok: false,
        message:
          response.status === 0 || response.status >= 300
            ? "Sign in to Easel again, then try connecting Google."
            : `The server answered ${response.status}.`,
      };
    }
    const { url } = (await response.json()) as { url?: string };
    if (!url || new URL(url).origin !== "https://accounts.google.com")
      return { ok: false, message: "Google sign-in isn’t set up on this server." };
    await shell.openExternal(url);
    return { ok: true };
  } catch {
    return { ok: false, message: "Couldn’t reach the server. Check your connection." };
  }
}
