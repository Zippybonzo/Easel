"use client";

import { Button } from "@/ui/button";
import { Bell, X } from "@/ui/icons";
import { useEffect, useState } from "react";

/**
 * Desktop notifications for Easel Chat. They come from the unread stream (`ChatProvider`), for
 * the same messages that get the in-app toast (mentions, replies, DMs and groups, in rooms not
 * muted), and only while you're not looking at Easel. Nothing is asked of the browser until you
 * choose to turn them on.
 *
 * The prompt asks once per device: it shows while the browser hasn't been asked
 * (`Notification.permission === "default"`) and you haven't answered it here. Turning them on
 * hands over to the browser's own question; "Not now" is remembered in this browser, so it
 * never comes back. Allowing or blocking in the browser settles it too.
 */

const ASKED_KEY = "easel:chat-notifications-asked";
/** Long enough to land in chat and get your bearings before anything asks for attention. */
const PROMPT_DELAY_MS = 2500;

export function notificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window && window.isSecureContext;
}

function askedHere(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) === "1";
  } catch {
    // Storage blocked: better to never ask than to ask on every visit.
    return true;
  }
}

function rememberAsked(): void {
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {}
}

/** Is anybody looking at this tab right now? */
export const lookingAtEasel = () => document.visibilityState === "visible" && document.hasFocus();

/**
 * Shows a desktop notification, if allowed. One per room at a time (`tag`), so a busy DM
 * updates its notification rather than stacking ten. Clicking it brings Easel forward and
 * opens the room.
 */
export function notifyChat(input: {
  roomId: string;
  title: string;
  body: string;
  onOpen: () => void;
}): void {
  if (!notificationsSupported() || Notification.permission !== "granted") return;
  try {
    const notification = new Notification(input.title, {
      body: input.body,
      tag: `easel-chat:${input.roomId}`,
      icon: "/logo.svg",
    });
    notification.onclick = () => {
      window.focus();
      input.onOpen();
      notification.close();
    };
  } catch {
    // Some mobile browsers only show notifications from a service worker; the toast still shows.
  }
}

async function askBrowser(): Promise<NotificationPermission> {
  // Older Safari only takes a callback.
  return new Promise((resolve) => {
    const result = Notification.requestPermission((answer) => resolve(answer));
    if (result) result.then(resolve, () => resolve(Notification.permission));
  });
}

/** The once-per-device invitation to turn chat notifications on. */
export function ChatNotificationPrompt() {
  const [show, setShow] = useState(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!notificationsSupported() || Notification.permission !== "default" || askedHere()) return;
    const timer = setTimeout(() => setShow(true), PROMPT_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  if (!show) return null;

  const close = () => {
    rememberAsked();
    setShow(false);
  };

  const turnOn = async () => {
    setAsking(true);
    // Whatever they answer, the browser now remembers it, so this prompt is done here.
    rememberAsked();
    const answer = await askBrowser().catch(() => Notification.permission);
    setShow(false);
    if (answer === "granted")
      notifyChat({
        roomId: "welcome",
        title: "Notifications are on",
        body: "You’ll hear about mentions and direct messages while you’re away from Easel.",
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
          Get a notification when someone mentions you or sends you a message while Easel is in the
          background.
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
