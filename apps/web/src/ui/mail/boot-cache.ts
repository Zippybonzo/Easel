import type { MailBootstrap } from "@/lib/mail/types";

/**
 * The last Mail bootstrap this browser saw for a person, kept so Mail paints before the network
 * answers. One entry per user, so whoever signs in next on a shared browser never gets the
 * previous person's mailbox, not even for a moment.
 */
const PREFIX = "easel:mail-bootstrap";
const keyFor = (userId: string) => `${PREFIX}:${userId}`;

export function readMailCache(userId: string): MailBootstrap | null {
  try {
    const saved = window.localStorage.getItem(keyFor(userId));
    const parsed = saved ? (JSON.parse(saved) as MailBootstrap) : null;
    return parsed?.database?.id ? parsed : null;
  } catch {
    return null;
  }
}

export function writeMailCache(userId: string, boot: MailBootstrap): void {
  try {
    window.localStorage.setItem(keyFor(userId), JSON.stringify(boot));
  } catch {
    // Storage full or blocked: Mail just loads the slow way.
  }
}

/** Forgets every saved mailbox in this browser. Called on sign-out. */
export function clearMailCache(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key === PREFIX || key?.startsWith(`${PREFIX}:`)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was persisted.
  }
}
