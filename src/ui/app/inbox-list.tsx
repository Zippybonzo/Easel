"use client";

import { apiPost } from "@/lib/fetcher";
import {
  type InboxFilter,
  type InboxItem,
  filterInbox,
  markInboxRead,
  markInboxUnread,
  parseJsonField,
  payloadSnippet,
} from "@/lib/inbox";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { ArrowUpRight, ExternalLink, Inbox, Link2, Mail, MailOpen } from "@/ui/icons";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { Avatar } from "../avatar";
import { Button } from "../button";
import { EmptyState } from "../empty-state";
import { EntriesContextMenu } from "../menu-entries";
import { PageIcon, type PageIconValue } from "../page-icon";
import { useToast } from "../toast";
import { useLinkActions } from "./page-actions";
import { useIntentPrefetch } from "./page-link";
import { useWorkspace } from "./providers";

const LABELS: Record<string, string> = {
  mention: "mentioned you",
  comment_reply: "replied to your comment",
  assigned: "assigned you",
  page_shared: "shared a page with you",
  access_request: "asked for access",
  access_granted: "granted you access",
  form_submission: "submitted a form response",
  date_reminder: "Reminder",
  teamspace_invite: "invited you to a teamspace",
  export_ready: "Your export is ready",
  verification_expired: "Page verification expired",
  automation: "Automation",
};

export function useInboxActions(
  apply: (ids?: string[]) => void,
  applyUnread?: (ids: string[]) => void,
) {
  const { unreadCount, setUnreadCount } = useWorkspace();
  const { toast } = useToast();
  const unreadRef = useRef(unreadCount);
  unreadRef.current = unreadCount;

  const markAllRead = useCallback(async () => {
    try {
      await apiPost("/api/notifications/read", {});
    } catch {
      toast("Couldn't mark notifications as read", { tone: "error" });
      return;
    }
    apply();
    setUnreadCount(0);
  }, [apply, setUnreadCount, toast]);

  const markRead = useCallback(
    async (item: InboxItem) => {
      if (item.read_at) return;
      try {
        await apiPost("/api/notifications/read", { ids: [item.id] });
      } catch {
        return;
      }
      apply([item.id]);
      setUnreadCount(Math.max(0, unreadRef.current - 1));
    },
    [apply, setUnreadCount],
  );

  const markUnread = useCallback(
    async (item: InboxItem) => {
      if (!item.read_at) return;
      try {
        await apiPost("/api/notifications/unread", { ids: [item.id] });
      } catch {
        toast("Couldn't mark the notification as unread", { tone: "error" });
        return;
      }
      applyUnread?.([item.id]);
      setUnreadCount(unreadRef.current + 1);
    },
    [applyUnread, setUnreadCount, toast],
  );

  return { markAllRead, markRead, markUnread };
}

export function InboxRow({
  item,
  onOpen,
  onMarkRead,
  onMarkUnread,
}: {
  item: InboxItem;
  onOpen: (item: InboxItem, event: React.MouseEvent) => void;
  onMarkRead?: (item: InboxItem) => void;
  onMarkUnread?: (item: InboxItem) => void;
}) {
  const { workspace } = useWorkspace();
  const links = useLinkActions();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const snippet = payloadSnippet(item.payload_json);
  const href = item.page_id ? `/${item.page_id}` : workspacePath(workspace.slug);
  const prefetch = useIntentPrefetch(href);
  return (
    <EntriesContextMenu
      entries={[
        {
          type: "item",
          label: "Open",
          icon: <ArrowUpRight size={15} />,
          onSelect: () => linkRef.current?.click(),
        },
        {
          type: "item",
          label: "Open in new tab",
          icon: <ExternalLink size={15} />,
          onSelect: () => {
            onMarkRead?.(item);
            links.openInNewTab(href);
          },
        },
        { type: "separator" },
        item.read_at
          ? onMarkUnread && {
              type: "item",
              label: "Mark as unread",
              icon: <Mail size={15} />,
              onSelect: () => onMarkUnread(item),
            }
          : onMarkRead && {
              type: "item",
              label: "Mark as read",
              icon: <MailOpen size={15} />,
              onSelect: () => onMarkRead(item),
            },
        {
          type: "item",
          label: "Copy link",
          icon: <Link2 size={15} />,
          onSelect: () => void links.copyLink(href),
        },
      ]}
    >
      <Link
        ref={linkRef}
        href={href}
        prefetch={false}
        {...prefetch}
        onClick={(event) => onOpen(item, event)}
        className={`easel-hover flex gap-2.5 rounded-[10px] px-2 py-2.5 hover:bg-[var(--bg-hover)] ${
          item.read_at ? "" : "bg-[var(--accent-bg)]"
        }`}
      >
        <Avatar
          name={item.global_name || item.username || "Easel"}
          src={item.avatar_url}
          userId={item.actor_id ?? "system"}
          size={26}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-[14px]">
            <span className="font-medium">{item.global_name || item.username || "Easel"}</span>{" "}
            {LABELS[item.kind] ?? item.kind}
          </span>
          {item.page_title ? (
            <span className="mt-0.5 flex items-center gap-1 text-[13px] text-[var(--text-secondary)]">
              <PageIcon icon={parseJsonField(item.page_icon) as PageIconValue} size={14} />
              {item.page_title}
            </span>
          ) : null}
          {snippet ? (
            <span className="mt-0.5 block truncate text-[13px] text-[var(--text-tertiary)]">
              {snippet}
            </span>
          ) : null}
        </span>
        <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
          {relativeTime(item.created_at)}
        </span>
      </Link>
    </EntriesContextMenu>
  );
}

export function InboxList({ notifications }: { notifications: InboxItem[] }) {
  const [items, setItems] = useState(notifications);
  const [tab, setTab] = useState<InboxFilter>("unread");
  const shown = filterInbox(items, tab);
  const apply = useCallback((ids?: string[]) => setItems((prev) => markInboxRead(prev, ids)), []);
  const applyUnread = useCallback(
    (ids: string[]) => setItems((prev) => markInboxUnread(prev, ids)),
    [],
  );
  const { markAllRead, markRead, markUnread } = useInboxActions(apply, applyUnread);

  return (
    <div>
      <div className="mb-3 flex items-center gap-1">
        {(["unread", "all"] as const).map((t) => (
          <button
            type="button"
            key={t}
            onClick={() => setTab(t)}
            className={`easel-hover h-7 rounded-[10px] px-2.5 text-[14px] font-medium capitalize ${
              tab === t ? "bg-[var(--bg-hover)] font-medium" : "text-[var(--text-secondary)]"
            }`}
          >
            {t}
          </button>
        ))}
        <Button size="sm" variant="subtle" className="ml-auto" onClick={() => void markAllRead()}>
          Mark all as read
        </Button>
      </div>

      {shown.length ? (
        shown.map((n) => (
          <InboxRow
            key={n.id}
            item={n}
            onOpen={(item) => void markRead(item)}
            onMarkRead={(item) => void markRead(item)}
            onMarkUnread={(item) => void markUnread(item)}
          />
        ))
      ) : (
        <EmptyState
          icon={<Inbox size={18} />}
          title={tab === "unread" ? "You are all caught up" : "No notifications yet"}
          description="Mentions, comment replies and access requests land here."
        />
      )}
    </div>
  );
}
