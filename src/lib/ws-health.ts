/**
 * Whether WebSockets get through from this browser. Some networks (corporate proxies, a few
 * antivirus suites and VPNs) refuse the upgrade or swallow its frames; collaboration then falls
 * back to plain HTTP (see src/editor/collab/http-sync.ts).
 *
 * The verdict is remembered in localStorage, shared by every tab, so a blocked browser goes
 * straight to HTTP instead of failing a few sockets on every page. It is checked again with
 * `/collab/probe`, a socket the Worker answers itself: the probe never touches a Durable
 * Object, so asking costs one Worker request whatever the answer.
 */

const KEY = "easel:ws-blocked";
/** How long a "blocked" verdict holds before sockets are tried normally again. */
const BLOCKED_TTL_MS = 6 * 60 * 60_000;
/** While blocked, a probe runs at most this often (across all tabs). */
export const REPROBE_MS = 10 * 60_000;
const PROBE_TIMEOUT_MS = 6_000;
export const WS_HEALTH_EVENT = "easel:ws-health";

type Stored = { at: number; probedAt: number };

function read(): Stored | null {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored>;
    if (typeof parsed.at !== "number") return null;
    return { at: parsed.at, probedAt: typeof parsed.probedAt === "number" ? parsed.probedAt : 0 };
  } catch {
    return null;
  }
}

function write(value: Stored | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (value) localStorage.setItem(KEY, JSON.stringify(value));
    else localStorage.removeItem(KEY);
  } catch {}
}

function announce(blocked: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(WS_HEALTH_EVENT, { detail: { blocked } }));
  } catch {}
}

/** In memory too: a browser with storage disabled still learns once per page load. */
let blockedInMemory = false;

export function wsBlocked(now = Date.now()): boolean {
  const stored = read();
  if (stored) return now - stored.at < BLOCKED_TTL_MS;
  return blockedInMemory;
}

export function markWsBlocked(now = Date.now()): void {
  const was = wsBlocked(now);
  blockedInMemory = true;
  write({ at: now, probedAt: now });
  if (!was) announce(true);
}

export function clearWsBlocked(): void {
  const was = wsBlocked();
  blockedInMemory = false;
  write(null);
  if (was) announce(false);
}

export function probeUrl(): string {
  const secure = typeof location !== "undefined" && location.protocol === "https:";
  const host = typeof location !== "undefined" ? location.host : "";
  return `${secure ? "wss:" : "ws:"}//${host}/collab/probe`;
}

let inflight: Promise<boolean> | null = null;

/** Opens a socket the Worker answers with "ok". True if that message arrives in time. */
export function probeWebSocket(
  createSocket: (url: string) => WebSocket = (url) => new WebSocket(url),
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<boolean> {
  if (inflight) return inflight;
  inflight = new Promise<boolean>((resolve) => {
    let socket: WebSocket | null = null;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        socket?.close();
      } catch {}
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      socket = createSocket(probeUrl());
    } catch {
      finish(false);
      return;
    }
    socket.onmessage = (event) => finish(event.data === "ok");
    socket.onerror = () => finish(false);
    socket.onclose = () => finish(false);
  }).finally(() => {
    inflight = null;
  });
  return inflight;
}

/**
 * While blocked, try again if no tab has in the last REPROBE_MS. Resolves true when sockets
 * work again (the verdict is cleared and every tab is told), false otherwise.
 */
export async function reprobeIfDue(now = Date.now()): Promise<boolean> {
  const stored = read();
  if (!stored && !blockedInMemory) return true;
  if (stored && now - stored.probedAt < REPROBE_MS) return false;
  write({ at: stored?.at ?? now, probedAt: now });
  const ok = await probeWebSocket();
  if (ok) clearWsBlocked();
  return ok;
}

export function onWsHealth(listener: (blocked: boolean) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) =>
    listener(!!(event as CustomEvent<{ blocked: boolean }>).detail?.blocked);
  // Another tab's verdict arrives as a storage event.
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) listener(wsBlocked());
  };
  window.addEventListener(WS_HEALTH_EVENT, handler);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(WS_HEALTH_EVENT, handler);
    window.removeEventListener("storage", onStorage);
  };
}
