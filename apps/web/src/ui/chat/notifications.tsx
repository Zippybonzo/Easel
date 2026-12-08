"use client";

import { desktop } from "@/lib/desktop";
import { apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Bell, X } from "@/ui/icons";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Notifications for Easel Chat, for mentions, replies, DMs and groups in rooms not muted. There
 * is no in-app toast for a message: the sidebar's unread badges say it arrived.
 *
 * - With an Easel tab open, the unread stream (`ChatProvider`) shows one while you're looking
 *   at another window.
 * - With Easel closed, the server sends a Web Push to each browser you turned them on in
 *   (`src/server/push`), and the service worker (`public/sw.js`) shows it.
 * - Inside Easel Desktop they're native notifications instead (`window.easelDesktop`, see
 *   packages/desktop-bridge): no browser permission to ask for and no Web Push, since the app
 *   keeps running with its window closed. Desktop shows one per message however many tabs
 *   report it, and none while its window has focus.
 * - Do not disturb (Settings → Notifications) holds all of them, toasts included.
 *
 * Nothing is asked of the browser until you choose to turn them on. The prompt asks once per
 * device: it shows while the browser hasn't been asked (`Notification.permission ===
 * "default"`) and you haven't answered it here. "Not now" is remembered in this browser, so it
 * never comes back; allowing or blocking in the browser settles it too.
 */

const ASKED_KEY = "easel:chat-notifications-asked";
/** Turned off on this device (Settings), though the browser still allows them. */
const OFF_KEY = "easel:notifications-off";
/** The subscription last given to the server, per person, so it isn't sent on every load. */
const sentKey = (userId: string) => `easel:push-sent:${userId}`;
/** Long enough to land in chat and get your bearings before anything asks for attention. */
const PROMPT_DELAY_MS = 2500;

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null): void => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
};

export function notificationsSupported(): boolean {
  if (desktop()) return true;
  return typeof window !== "undefined" && "Notification" in window && window.isSecureContext;
}

const pushSupported = () =>
  !desktop() && notificationsSupported() && "serviceWorker" in navigator && "PushManager" in window;

/** Notifications are on here: the browser allows them and they weren't turned off on this device. */
export const notificationsOnHere = () =>
  desktop()
    ? read(OFF_KEY) !== "1"
    : notificationsSupported() && Notification.permission === "granted" && read(OFF_KEY) !== "1";

/** Is anybody looking at this tab right now? */
export const lookingAtEasel = () => document.visibilityState === "visible" && document.hasFocus();

// ----- Do not disturb ------------------------------------------------------------------------

let dndUntil: string | null = null;
const dndListeners = new Set<() => void>();

/** What the server says (loaded with the chat store, and set from Settings). */
export function setDndUntil(until: string | null | undefined): void {
  const next = until ?? null;
  if (next === dndUntil) return;
  dndUntil = next;
  for (const fn of dndListeners) fn();
}

export const dndActive = (now = Date.now()) => !!dndUntil && Date.parse(dndUntil) > now;

export function useDndUntil(): string | null {
  return useSyncExternalStore(
    (fn) => {
      dndListeners.add(fn);
      return () => dndListeners.delete(fn);
    },
    () => dndUntil,
    () => null,
  );
}

// ----- Showing one ---------------------------------------------------------------------------

/**
 * Shows a notification from an open tab, if allowed and not on do not disturb. One per room at
 * a time (`tag`), so a busy DM updates its notification rather than stacking ten. Through the
 * service worker when there is one (the only way on some phones), else directly.
 */
export function notifyChat(input: {
  roomId: string;
  title: string;
  body: string;
  /** Where clicking it goes (the service worker opens this). */
  url: string;
  onOpen: () => void;
}): void {
  if (!notificationsOnHere() || dndActive()) return;
  const app = desktop();
  if (app) {
    app.notify({
      tag: `easel-chat:${input.roomId}`,
      title: input.title,
      body: input.body,
      path: input.url,
    });
    return;
  }
  const options = { body: input.body, tag: `easel-chat:${input.roomId}`, icon: "/logo.svg" };
  const direct = () => {
    try {
      const notification = new Notification(input.title, options);
      notification.onclick = () => {
        window.focus();
        input.onOpen();
        notification.close();
      };
    } catch {
      // Some mobile browsers only show notifications from a service worker; the toast still shows.
    }
  };
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) {
    direct();
    return;
  }
  navigator.serviceWorker.ready
    .then((reg) => reg.showNotification(input.title, { ...options, data: { url: input.url } }))
    .catch(direct);
}

// ----- Push ----------------------------------------------------------------------------------

function keyBytes(value: string): Uint8Array {
  const s = atob(
    value
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(value.length / 4) * 4, "="),
  );
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/**
 * Makes sure this browser gets pushes for this person: the service worker is installed, it has
 * a subscription, and the server has it. Quiet and cheap when all of that is already so (no
 * request at all). Answers whether push is set up.
 */
export async function syncPush(userId: string): Promise<boolean> {
  if (!pushSupported() || !notificationsOnHere()) return false;
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { key } = await apiGet<{ key: string | null }>("/api/push");
      // Push isn't set up on this server; notifications from an open tab still work.
      if (!key) return false;
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(key) as BufferSource,
      });
    }
    if (read(sentKey(userId)) === sub.endpoint) return true;
    await apiPost("/api/push", sub.toJSON());
    write(sentKey(userId), sub.endpoint);
    return true;
  } catch {
    return false;
  }
}

/** Stops pushes to this browser (turned off here, or signing out). Never throws or hangs long. */
export async function forgetPushHere(userId?: string): Promise<void> {
  if (!pushSupported()) return;
  const work = (async () => {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await apiDelete(`/api/push?endpoint=${encodeURIComponent(sub.endpoint)}`).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  })().catch(() => {});
  if (userId) write(sentKey(userId), null);
  await Promise.race([work, new Promise((r) => setTimeout(r, 1500))]);
}

async function askBrowser(): Promise<NotificationPermission> {
  // Older Safari only takes a callback.
  return new Promise((resolve) => {
    const result = Notification.requestPermission((answer) => resolve(answer));
    if (result) result.then(resolve, () => resolve(Notification.permission));
  });
}

/** Turns notifications on here: the browser's question if it hasn't been asked, then push. */
export async function enableNotifications(userId: string): Promise<NotificationPermission> {
  if (!notificationsSupported()) return "denied";
  write(ASKED_KEY, "1");
  // The desktop app shows them natively; there's no browser permission to ask for.
  if (desktop()) {
    write(OFF_KEY, null);
    return "granted";
  }
  const answer =
    Notification.permission === "default"
      ? await askBrowser().catch(() => Notification.permission)
      : Notification.permission;
  if (answer === "granted") {
    write(OFF_KEY, null);
    await syncPush(userId);
  }
  return answer;
}

/** Turns them off on this device only; the browser's permission stays as it is. */
export async function disableNotifications(userId: string): Promise<void> {
  write(OFF_KEY, "1");
  await forgetPushHere(userId);
}

// ----- The prompt ----------------------------------------------------------------------------

/** The once-per-device invitation to turn chat notifications on. */
export function ChatNotificationPrompt({ userId }: { userId: string }) {
  const [show, setShow] = useState(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    // Easel Desktop has them on from the start (Settings → Notifications turns them off).
    if (desktop()) return;
    if (!notificationsSupported() || Notification.permission !== "default") return;
    if (read(ASKED_KEY) === "1" || read(OFF_KEY) === "1") return;
    const timer = setTimeout(() => setShow(true), PROMPT_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  if (!show) return null;

  const close = () => {
    write(ASKED_KEY, "1");
    setShow(false);
  };

  const turnOn = async () => {
    setAsking(true);
    const answer = await enableNotifications(userId);
    setShow(false);
    if (answer === "granted")
      notifyChat({
        roomId: "welcome",
        title: "Notifications are on",
        body: "You’ll hear about mentions and direct messages, even with Easel closed.",
        url: location.pathname,
        onOpen: () => {},
      });
  };

  return (
    <div
      role="dialog"
      aria-labelledby="easel-chat-notify-title"
      aria-describedby="easel-chat-notify-body"
      className="easel-chat-notify-prompt easel-toast"
    >
      <span className="easel-chat-notify-mark" aria-hidden>
        <Bell size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <div id="easel-chat-notify-title" className="text-[14px] font-semibold">
          Don’t miss a message
        </div>
        <p
          id="easel-chat-notify-body"
          className="mt-0.5 text-[13px] leading-[18px] text-[var(--text-secondary)]"
        >
          Get a notification when someone mentions you or sends you a message, even when Easel isn’t
          open.
        </p>
        <div className="mt-3 flex gap-2">
          <Button variant="primary" size="sm" onClick={turnOn} loading={asking}>
            Turn on notifications
          </Button>
          <Button variant="subtle" size="sm" onClick={close} disabled={asking}>
            Not now
          </Button>
        </div>
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={close}
        disabled={asking}
        className="easel-hover easel-tap-target flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <X size={14} />
      </button>
    </div>
  );
}
