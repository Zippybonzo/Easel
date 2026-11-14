"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { AccessRequestActions } from "@/ui/app/access-requests";
import { useWorkspace } from "@/ui/app/providers";
import { ScreenSection } from "@/ui/app/screen";
import { Button } from "@/ui/button";
import { ArrowRight, Bell, Check, Users } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRef, useState } from "react";

/** One row of "Needs you", already worded by the server (it knows the viewer's zone). */
export type NeedsRow = {
  key: string;
  group: "access" | "due" | "mention" | "reminder";
  href: string;
  title: string;
  /** The title is a stand-in (the page's first line, or "Untitled"): shown muted. */
  titleFallback?: boolean;
  icon: unknown;
  kind: string | null;
  /** The line under the title: "Ada mentioned you · 2h", "Due today · Tasks". */
  line: string;
  /** The quoted words, when there are some (a comment, a request's note). */
  snippet: string | null;
  /** "danger" for overdue: the one row type that earns color. */
  tone: "danger" | null;
  notificationIds: string[];
  request?: { id: string; name: string; guest: boolean };
};

/**
 * Things waiting on this person, first on Home. Each row opens what it is about; a mention
 * can be marked read and a request answered in place, and the row goes away (with Undo).
 * When the last row goes, so does the section.
 */
export function NeedsYou({
  rows,
  hidden,
  inboxHref,
}: {
  rows: NeedsRow[];
  /** How many more there are than fit; "Show all" opens Inbox. */
  hidden: number;
  inboxHref: string;
}) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const { unreadCount, setUnreadCount } = useWorkspace();
  const unreadRef = useRef(unreadCount);
  unreadRef.current = unreadCount;
  const { toast } = useToast();

  const hide = (key: string, on = true) =>
    setGone((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const read = async (row: NeedsRow, withUndo: boolean) => {
    const ids = row.notificationIds;
    if (!ids.length) return;
    if (withUndo) hide(row.key);
    try {
      await apiPost("/api/notifications/read", { ids });
    } catch {
      if (withUndo) {
        hide(row.key, false);
        toast("Couldn't mark it as read", { tone: "error" });
      }
      return;
    }
    setUnreadCount(Math.max(0, unreadRef.current - ids.length));
    if (!withUndo) return;
    toast("Marked as read", {
      action: {
        label: "Undo",
        onClick: () =>
          void apiPost("/api/notifications/unread", { ids })
            .then(() => {
              hide(row.key, false);
              setUnreadCount(unreadRef.current + ids.length);
            })
            .catch(() => toast("Couldn't mark it as unread again", { tone: "error" })),
      },
    });
  };

  const visible = rows.filter((row) => !gone.has(row.key));
  if (!visible.length) return null;

  return (
    <ScreenSection
      title="Needs you"
      icon={<Bell size={14} />}
      action={
        hidden > 0 ? (
          <Link
            href={inboxHref}
            className="easel-hover flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            Show all
            <ArrowRight size={12} />
          </Link>
        ) : null
      }
    >
      <ul
        className="flex flex-col rounded-[12px] bg-[var(--bg-primary)] p-1"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        {visible.map((row) => (
          <li
            key={row.key}
            className="easel-hover group relative flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 rounded-[8px] px-2 py-1.5 hover:bg-[var(--bg-hover)] sm:flex-nowrap"
          >
            <Link
              href={row.href}
              prefetch={false}
              onClick={() => void read(row, false)}
              className={cn(
                "flex min-w-0 flex-1 items-center gap-3 outline-none after:absolute after:inset-0 after:rounded-[8px] focus-visible:after:shadow-[var(--shadow-focus)]",
                // On a phone a request's answer goes on its own line under the title.
                row.request && "basis-full sm:basis-auto",
              )}
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                {row.kind === "teamspace" ? (
                  <Users size={16} className="text-[var(--text-secondary)]" />
                ) : (
                  <PageIcon icon={row.icon as never} size={16} kind={row.kind as never} />
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className={cn(
                    "truncate text-[14px] leading-5",
                    row.titleFallback && "text-[var(--text-tertiary)]",
                  )}
                >
                  {row.title}
                </span>
                <span
                  className={cn(
                    "truncate text-[12px] leading-4",
                    row.tone === "danger"
                      ? "text-[var(--danger-text)]"
                      : "text-[var(--text-secondary)]",
                  )}
                >
                  {row.line}
                  {row.snippet ? (
                    <span className="text-[var(--text-tertiary)]"> · {row.snippet}</span>
                  ) : null}
                </span>
              </span>
            </Link>
            {/* Above the row's link layer, so the buttons answer instead of opening the page. */}
            {row.request ? (
              <AccessRequestActions
                requestId={row.request.id}
                name={row.request.name}
                guest={row.request.guest}
                onResolved={(status) => {
                  hide(row.key, status !== "pending");
                  if (status !== "pending") void read(row, false);
                }}
                className="relative ml-8 shrink-0 sm:ml-0"
              />
            ) : row.group === "mention" && row.notificationIds.length ? (
              <Button
                size="xs"
                variant="subtle"
                onClick={() => void read(row, true)}
                className="relative shrink-0 opacity-100 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:opacity-100"
                aria-label={`Mark ${row.title} as read`}
              >
                <Check size={14} />
                <span className="hidden sm:inline">Mark read</span>
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </ScreenSection>
  );
}
