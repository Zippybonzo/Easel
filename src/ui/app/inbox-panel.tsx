"use client";

import { cn } from "@/lib/cn";
import {
  INBOX_PANEL_ID,
  type InboxFilter,
  type InboxItem,
  countUnread,
  filterInbox,
} from "@/lib/inbox";
import { CheckCheck, ChevronsLeft, Inbox, ListFilter } from "@/ui/icons";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { EmptyState } from "../empty-state";
import { ErrorBoundary } from "../error-boundary";
import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../menu";
import { PanelError } from "../panel-error";
import { Skeleton } from "../skeleton";
import { Tooltip } from "../tooltip";
import { headerButtonClass } from "./header-button";
import { InboxRow, useInboxActions } from "./inbox-list";
import { loadInbox, patchInbox, patchInboxUnread, readInbox, subscribeInbox } from "./inbox-store";
import { sameThreadUnread } from "./inbox-target";
import { useWorkspace } from "./providers";

export { warmInbox } from "./inbox-store";

const EXIT_MS = 140;
const SKELETON_WIDTHS = ["w-3/4", "w-2/3", "w-4/5", "w-3/5", "w-2/3"];
const STAYS_OPEN =
  "[data-radix-popper-content-wrapper], [data-radix-portal], [role='dialog'], [role='menu'], [role='listbox'], [aria-label='Resize sidebar']";

export function InboxPanel({
  open,
  onClose,
  triggerRef,
  floating = false,
}: {
  open: boolean;
  onClose: (options?: { restoreFocus?: boolean }) => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  /** The sidebar floats (inset 8px, rounded), so the panel floats beside it rather than over it. */
  floating?: boolean;
}) {
  const { workspace, unreadCount, setUnreadCount } = useWorkspace();
  const workspaceId = workspace.id;
  const [present, setPresent] = useState(open);
  const [filter, setFilter] = useState<InboxFilter>("unread");
  // Requests answered here stay in Unread until the panel closes, showing their answer.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menuOpen;

  const items = useSyncExternalStore(
    subscribeInbox,
    () => readInbox(workspaceId),
    () => null,
  );
  const apply = useCallback((ids?: string[]) => patchInbox(workspaceId, ids), [workspaceId]);
  const applyUnread = useCallback(
    (ids: string[]) => patchInboxUnread(workspaceId, ids),
    [workspaceId],
  );
  const { markAllRead, markRead, markUnread } = useInboxActions(apply, applyUnread);

  if (open && !present) setPresent(true);

  useEffect(() => {
    if (open) return;
    setAnswered(new Set());
    const timer = setTimeout(() => setPresent(false), EXIT_MS);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    loadInbox(workspaceId)
      .then((unread) => {
        if (live && unread !== null) setUnreadCount(unread);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [open, workspaceId, attempt, setUnreadCount]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || menuOpenRef.current) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || menuOpenRef.current) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      if (target.closest(STAYS_OPEN)) return;
      onClose({ restoreFocus: false });
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, onClose, triggerRef]);

  const openItem = useCallback(
    (item: InboxItem, event: React.MouseEvent) => {
      void markRead(item, sameThreadUnread(items ?? [], item));
      const plain =
        event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
      if (!plain) return;
      // Focus follows the person into what they opened, not back to the sidebar button.
      onClose({ restoreFocus: false });
      document.getElementById("easel-main")?.focus({ preventScroll: true });
    },
    [items, markRead, onClose],
  );

  if (!present) return null;

  const shown = items
    ? filter === "unread"
      ? items.filter((item) => !item.read_at || answered.has(item.id))
      : filterInbox(items, filter)
    : [];
  // What is on screen decides once it has loaded, so the button never looks clickable over an
  // empty Unread list because of a count that hasn't caught up yet.
  const hasUnread = items ? countUnread(items) > 0 : unreadCount > 0;

  return (
    <div
      ref={panelRef}
      id={INBOX_PANEL_ID}
      role="dialog"
      aria-label="Inbox"
      tabIndex={-1}
      data-state={open ? "open" : "closed"}
      inert={!open}
      className={cn(
        "easel-inbox fixed z-40 flex flex-col overflow-hidden border-[var(--border)] bg-[var(--bg-primary)] print:hidden",
        floating ? "rounded-[12px] border" : "border-x",
      )}
      style={
        floating
          ? {
              // The sidebar sits 8px in from the edge; the panel keeps the same gap beside it.
              left: "calc(var(--sidebar-width) + 16px)",
              top: "calc(var(--easel-banner-height, 0px) + 8px)",
              width: "min(420px, calc(100vw - var(--sidebar-width) - 32px))",
              height: "calc(100dvh - var(--easel-banner-height, 0px) - 16px)",
              boxShadow: "var(--shadow-popover)",
            }
          : {
              left: "var(--sidebar-width)",
              top: "var(--easel-banner-height, 0px)",
              width: "min(420px, calc(100vw - var(--sidebar-width) - 16px))",
              height: "calc(100dvh - var(--easel-banner-height, 0px))",
              boxShadow: "var(--shadow-popover)",
              clipPath: "inset(0 -40px 0 0)",
            }
      }
    >
      <div className="flex h-[var(--topbar-height)] shrink-0 items-center gap-0.5 border-b border-[var(--border)] pl-4 pr-2">
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold">Inbox</h2>
        <Menu onOpenChange={setMenuOpen}>
          <Tooltip label={filter === "unread" ? "Filter: unread" : "Filter: all"}>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label="Filter notifications"
                className={headerButtonClass({ active: menuOpen })}
              >
                <ListFilter size={16} />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent align="end" className="w-[160px]">
            <MenuLabel>Show</MenuLabel>
            <MenuRadioGroup
              value={filter}
              onValueChange={(value) => {
                setFilter(value as InboxFilter);
                setAnswered(new Set());
              }}
            >
              <MenuRadioItem value="unread">Unread</MenuRadioItem>
              <MenuRadioItem value="all">All</MenuRadioItem>
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
        <Tooltip label="Mark all as read">
          <button
            type="button"
            aria-label="Mark all as read"
            disabled={!hasUnread}
            onClick={() =>
              void markAllRead((items ?? []).filter((i) => !i.read_at).map((i) => i.id))
            }
            className={headerButtonClass({})}
          >
            <CheckCheck size={16} />
          </button>
        </Tooltip>
        <Tooltip label="Close" shortcut="Escape">
          <button
            type="button"
            aria-label="Close"
            onClick={() => onClose()}
            className={headerButtonClass({})}
          >
            <ChevronsLeft size={16} />
          </button>
        </Tooltip>
      </div>

      <div
        aria-busy={!items && !failed}
        className="easel-touch-scroll easel-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-2"
      >
        <ErrorBoundary
          label="Inbox"
          resetKey={items}
          fallback={({ reset }) => <PanelError title="Inbox failed to load" onRetry={reset} />}
        >
          {!items ? (
            failed ? (
              <PanelError
                title="Could not load your inbox"
                onRetry={() => setAttempt((n) => n + 1)}
              />
            ) : (
              <InboxSkeleton />
            )
          ) : shown.length ? (
            shown.map((item) => (
              <InboxRow
                key={item.id}
                item={item}
                onOpen={openItem}
                onMarkRead={(row) => void markRead(row)}
                onMarkUnread={(row) => void markUnread(row)}
                onAnswered={(row) => {
                  setAnswered((prev) => new Set(prev).add(row.id));
                  void markRead(row);
                }}
              />
            ))
          ) : (
            <InboxEmpty filter={filter} hasRead={items.length > 0} />
          )}
        </ErrorBoundary>
      </div>
    </div>
  );
}

function InboxSkeleton() {
  return (
    <div>
      {SKELETON_WIDTHS.map((width, i) => (
        <div key={i} className="flex gap-2.5 px-2 py-2.5">
          <Skeleton className="h-[26px] w-[26px] shrink-0" radius={9999} />
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
            <Skeleton className={`h-[14px] ${width}`} />
            <Skeleton className="h-[12px] w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

function InboxEmpty({ filter, hasRead }: { filter: InboxFilter; hasRead: boolean }) {
  return (
    <EmptyState
      compact
      className="easel-fade flex-1 pb-[var(--topbar-height)]"
      icon={<Inbox size={20} />}
      title={filter === "unread" ? "You’re all caught up" : "No notifications yet"}
      description={
        filter === "unread" && hasRead
          ? "Use the filter to see notifications you have read."
          : "Mentions, comment replies, access requests and reminders land here."
      }
    />
  );
}
