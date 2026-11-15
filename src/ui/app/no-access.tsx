"use client";

import { ApiError, apiPost } from "@/lib/fetcher";
import { Clock, Lock } from "@/ui/icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../button";
import { Textarea } from "../inputs";
import { useToast } from "../toast";
import { type NoAccessView, noAccessCopy, noAccessView } from "./access-request-state";
import { NotFoundChrome } from "./not-found-chrome";
import { useWorkspace } from "./providers";
import { WorkspaceGuard } from "./workspace-guard";

const NOTE_MAX = 500;
const PENDING_POLL_MS = 15000;

type Outcome =
  | { status: "pending"; requestId: string; requestedAt: string }
  | { status: "no_approvers" };

/**
 * Shown instead of "Page not found" to a member who opens a link to a page they can't open.
 * It says nothing about the page (no title, icon or place) and offers to ask for it.
 */
export function NoAccess({
  pageId,
  workspaceId,
  request,
}: {
  pageId: string;
  workspaceId: string;
  request: { status: "pending" | "denied"; requestedAt: string; updatedAt: string } | null;
}) {
  const { user } = useWorkspace();
  const router = useRouter();
  const { toast } = useToast();
  const [view, setView] = useState<NoAccessView>(() => noAccessView(request));
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const answered = useRef(false);
  const noteId = useId();
  const copy = noAccessCopy(view);
  const Icon = view.kind === "pending" ? Clock : Lock;

  // A refresh that finds the request answered (denied) updates the screen.
  const stored = request ? `${request.status}:${request.updatedAt}` : null;
  useEffect(() => {
    if (stored) setView(noAccessView(request));
  }, [stored]);

  // Presence never lists someone on a page they can't open: tell the announcer (providers.tsx)
  // this isn't a page they are on, and let it announce again once the page opens.
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-no-access", "");
    window.dispatchEvent(new Event("easel:navigate"));
    return () => {
      root.removeAttribute("data-no-access");
      window.dispatchEvent(new Event("easel:navigate"));
    };
  }, []);

  // Once someone approves, the page opens by itself: on coming back to the tab, and every so
  // often while it is in view (a refresh that finds no change renders the same screen).
  useEffect(() => {
    if (view.kind !== "pending") return;
    const check = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(check, PENDING_POLL_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [view.kind, router]);

  // After asking, the heading says what happened; move focus there so it is read out.
  useEffect(() => {
    if (answered.current) headingRef.current?.focus();
  }, [view.kind]);

  const ask = async () => {
    if (sending) return;
    setSending(true);
    try {
      const res = await apiPost<Outcome>(`/api/pages/${pageId}/access-requests`, {
        message: note.trim() || null,
      });
      answered.current = true;
      setView(
        res.status === "pending"
          ? { kind: "pending", requestedAt: res.requestedAt }
          : { kind: "no_approvers" },
      );
      setNote("");
    } catch (e) {
      // Access arrived in the meantime: show the page.
      if (e instanceof ApiError && e.status === 409) router.refresh();
      else
        toast(e instanceof ApiError ? e.message : "Couldn't send the request", { tone: "error" });
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <title>No access · Easel</title>
      <NotFoundChrome title="No access" />
      <WorkspaceGuard workspaceId={workspaceId} />
      <div className="easel-fade mx-auto flex min-h-[60vh] w-full max-w-[420px] flex-col items-center justify-center px-6 pb-12 text-center">
        <span
          aria-hidden
          className="mb-5 flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--bg-hover)] text-[var(--text-secondary)]"
        >
          <Icon size={16} />
        </span>
        <div aria-live="polite" aria-atomic>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-[22px] font-semibold leading-[28px] outline-none [text-wrap:balance]"
          >
            {copy.title}
          </h1>
          <p
            className="mt-2 text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]"
            suppressHydrationWarning
          >
            {copy.description}
          </p>
        </div>
        {copy.action ? (
          <form
            className="mt-5 flex w-full flex-col items-center gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <label htmlFor={noteId} className="sr-only">
              Note for the people who can share it (optional)
            </label>
            <Textarea
              id={noteId}
              value={note}
              maxLength={NOTE_MAX}
              rows={2}
              placeholder="Add a note (optional)"
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void ask();
                }
              }}
              className="min-h-[60px] text-left"
            />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button type="submit" variant="primary" loading={sending}>
                {copy.action}
              </Button>
              <Button asChild variant="outline">
                <Link href="/">Go home</Link>
              </Button>
            </div>
          </form>
        ) : (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <Button asChild variant="outline">
              <Link href="/">Go home</Link>
            </Button>
          </div>
        )}
        <p className="mt-5 text-[12px] leading-[16px] text-[var(--text-secondary)]">
          Signed in as {user.name}
        </p>
      </div>
    </>
  );
}
