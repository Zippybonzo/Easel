"use client";

import { api } from "@/lib/fetcher";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Quietly discards a page its creator made and left without using: "+", then a change of mind.
 * No toast and no dialog; the page is simply not in the sidebar afterwards.
 *
 * The client only ever says "I left this page and did not touch it". The server decides, from
 * everything it knows (title, icon, comments, children, who else opened it, and the body as the
 * page's Durable Object holds it), and does nothing to a page that was used. See
 * `discardUntouchedPage` in src/server/db/queries/discard.ts.
 *
 * When it asks:
 * - Leaving within the app (the page view unmounts, or shows another page): after the title and
 *   description savers have flushed, so a title typed in the last moment always lands first. A
 *   page whose title, description, icon, cover or body was touched in this visit is never sent,
 *   even if the person cleared it again.
 * - Closing the tab: a reload looks the same as a close from inside the page, and discarding on
 *   a reload would make a fresh page vanish under the person. So the tab only notes the page as
 *   left (localStorage); the page coming back (a reload) clears the note, and otherwise another
 *   open tab, or the next time the app is opened, sends the request.
 */

const PENDING_KEY = "easel:left-unused";
/** How long another tab waits after a close before asking, so a reload can claim the page. */
const CLOSE_GRACE_MS = 8000;
/** Notes older than the server's window are dropped: it would say no anyway. */
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Page views alive in this tab, by page id (Strict Mode mounts twice; a remount is not a leave). */
const mounted = new Map<string, number>();
/** Pages this tab discarded, and where to go instead (back/forward can restore a cached view). */
const discarded = new Map<string, string>();

type Pending = Record<string, number>;

function readPending(): Pending {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    const value = raw ? (JSON.parse(raw) as unknown) : null;
    return value && typeof value === "object" ? (value as Pending) : {};
  } catch {
    return {};
  }
}

function writePending(next: Pending): void {
  try {
    if (Object.keys(next).length) localStorage.setItem(PENDING_KEY, JSON.stringify(next));
    else localStorage.removeItem(PENDING_KEY);
  } catch {}
}

function notePending(pageId: string): void {
  writePending({ ...readPending(), [pageId]: Date.now() });
}

function clearPending(pageId: string): void {
  const pending = readPending();
  if (!(pageId in pending)) return;
  delete pending[pageId];
  writePending(pending);
}

const shownHere = (pageId: string) => (mounted.get(pageId) ?? 0) > 0;

const isOpenHere = (pageId: string) =>
  shownHere(pageId) || (typeof location !== "undefined" && location.pathname === `/${pageId}`);

/** Asks the server; on yes, the sidebar lets the page go. Failures change nothing. */
async function requestDiscard(
  pageId: string,
  keepalive = false,
  refresh?: () => void,
): Promise<void> {
  try {
    const result = await api<{ discarded: boolean; to?: string }>(`/api/pages/${pageId}/discard`, {
      method: "POST",
      json: {},
      keepalive,
    });
    if (!result?.discarded) return;
    discarded.set(pageId, result.to ?? "/");
    window.dispatchEvent(new CustomEvent("easel:page-trashed", { detail: { id: pageId } }));
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
    // The screen we left for (Home, a teamspace) was rendered while the request was in flight
    // and may still list the page; render it again without it.
    refresh?.();
  } catch {}
}

/** Sends what closed tabs left noted. `minAgeMs` leaves recent notes to a reload in progress. */
export function sweepLeftPages(minAgeMs = 0): void {
  const pending = readPending();
  const now = Date.now();
  let changed = false;
  for (const [pageId, leftAt] of Object.entries(pending)) {
    if (typeof leftAt !== "number" || now - leftAt > PENDING_MAX_AGE_MS) {
      delete pending[pageId];
      changed = true;
      continue;
    }
    if (isOpenHere(pageId)) {
      delete pending[pageId];
      changed = true;
      continue;
    }
    if (now - leftAt < minAgeMs) continue;
    delete pending[pageId];
    changed = true;
    void requestDiscard(pageId);
  }
  if (changed) writePending(pending);
}

let listening = false;

/** Once per tab: sweep now (the app was just opened), and whenever another tab closes a page. */
export function useLeftPagesSweep(): void {
  useEffect(() => {
    if (listening) return;
    listening = true;
    sweepLeftPages(CLOSE_GRACE_MS);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PENDING_KEY) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => sweepLeftPages(CLOSE_GRACE_MS), CLOSE_GRACE_MS + 500);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listening = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
}

/**
 * Wires a page view up. `candidate` is the server's first look (the viewer made this page in
 * the last day and it has nothing in it); `touched` reports whether anything was put into the
 * page during this visit; `flush` sends what the title and description savers still hold.
 */
export function useDiscardOnLeave(
  pageId: string,
  candidate: boolean,
  touched: () => boolean,
  flush: () => Promise<unknown>,
): void {
  const router = useRouter();
  const latest = useRef({ candidate, touched, flush });
  latest.current = { candidate, touched, flush };

  useEffect(() => {
    // Back or forward onto a page this tab discarded: its cached view would be a dead end.
    const landing = discarded.get(pageId);
    if (landing) {
      router.replace(landing);
      return;
    }
    mounted.set(pageId, (mounted.get(pageId) ?? 0) + 1);
    clearPending(pageId);

    const left = () => latest.current.candidate && !latest.current.touched();
    const onHide = () => {
      if (left()) notePending(pageId);
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      mounted.set(pageId, (mounted.get(pageId) ?? 1) - 1);
      if (!left()) return;
      const { flush: flushSavers } = latest.current;
      // After this commit: a Strict Mode remount, or the same page shown again, is not a leave.
      setTimeout(() => {
        if (shownHere(pageId)) return;
        void flushSavers().then(
          () => requestDiscard(pageId, true, () => router.refresh()),
          () => {},
        );
      }, 0);
    };
  }, [pageId, router]);
}
