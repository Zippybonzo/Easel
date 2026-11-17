"use client";

import { openAgent } from "@/ai/open";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiPost, apiPut } from "@/lib/fetcher";
import {
  type InboxFilter,
  type InboxItem,
  countUnread,
  markInboxRead,
  markInboxUnread,
  parseJsonField,
  payloadSnippet,
} from "@/lib/inbox";
import { assignmentRole } from "@/lib/inbox-assignment";
import { workspacePath } from "@/lib/paths";
import {
  ArrowUpRight,
  Check,
  CheckCheck,
  ExternalLink,
  Inbox,
  Link2,
  Mail,
  MailOpen,
} from "@/ui/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { EaselAgentFace } from "../ai/agent-avatar";
import { AgentIcon } from "../ai/agents/agent-icon";
import { Avatar } from "../avatar";
import { Button, iconButtonClass } from "../button";
import { requestComment } from "../comments/compose-request";
import { Timestamp } from "../comments/timestamp";
import { EmptyState } from "../empty-state";
import { EntriesContextMenu } from "../menu-entries";
import { PageIcon, type PageIconValue } from "../page-icon";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import {
  type AccessRequestStatus,
  type InboxAccessRequest,
  type InboxJoinRequest,
  inboxAccessRequest,
  inboxJoinRequest,
  roleLabel,
} from "./access-request-state";
import { AccessRequestActions } from "./access-requests";
import { PLATFORM_KINDS, PlatformInboxRow, type PlatformItem } from "./inbox-platform";
import { inboxComment, inboxHref, platformHref, sameThreadUnread } from "./inbox-target";
import { useLinkActions } from "./page-actions";
import { useIntentPrefetch } from "./page-link";
import { useWorkspace } from "./providers";
import { useShell } from "./shell";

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
  agent_message: "messaged you",
};

export function useInboxActions(
  apply: (ids?: string[]) => void,
  applyUnread?: (ids: string[]) => void,
) {
  const { unreadCount, setUnreadCount } = useWorkspace();
  const { toast } = useToast();
  const unreadRef = useRef(unreadCount);
  unreadRef.current = unreadCount;

  /** `unread` are the items showing as unread now, so the toast can bring them back. */
  const markAllRead = useCallback(
    async (unread: readonly string[] = []) => {
      let marked: string[] | undefined;
      try {
        marked = (await apiPost<{ marked?: string[] }>("/api/notifications/read", {})).marked;
      } catch {
        toast("Couldn’t mark notifications as read", { tone: "error" });
        return;
      }
      apply();
      setUnreadCount(0);
      // What the server actually changed, which can be more than the list on screen shows.
      const ids = (marked ?? unread).slice(0, 500);
      if (!ids.length) return;
      toast(ids.length === 1 ? "Marked 1 notification as read" : `Marked ${ids.length} as read`, {
        action: {
          label: "Undo",
          onClick: () =>
            void apiPost("/api/notifications/unread", { ids })
              .then(() => {
                applyUnread?.(ids);
                setUnreadCount(unreadRef.current + ids.length);
              })
              .catch(() => toast("Couldn’t mark them as unread again", { tone: "error" })),
        },
      });
    },
    [apply, applyUnread, setUnreadCount, toast],
  );

  /** Marks the item read, and `also` (other unread items, such as the rest of its thread). */
  const markRead = useCallback(
    async (item: InboxItem, also: readonly string[] = []) => {
      const ids = [...(item.read_at ? [] : [item.id]), ...also];
      if (!ids.length) return;
      try {
        await apiPost("/api/notifications/read", { ids });
      } catch {
        return;
      }
      apply(ids);
      setUnreadCount(Math.max(0, unreadRef.current - ids.length));
    },
    [apply, setUnreadCount],
  );

  const markUnread = useCallback(
    async (item: InboxItem) => {
      if (!item.read_at) return;
      try {
        await apiPost("/api/notifications/unread", { ids: [item.id] });
      } catch {
        toast("Couldn’t mark the notification as unread", { tone: "error" });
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
  onAnswered,
}: {
  item: InboxItem;
  onOpen: (item: InboxItem, event: React.MouseEvent) => void;
  onMarkRead?: (item: InboxItem) => void;
  onMarkUnread?: (item: InboxItem) => void;
  /** A request was answered in place (it is read now, but should stay where it is). */
  onAnswered?: (item: InboxItem) => void;
}) {
  const { workspace } = useWorkspace();
  const { openPanel } = useShell();
  const pathname = usePathname();
  const links = useLinkActions();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const role = assignmentRole(item.kind, item.payload_json);
  const request = inboxAccessRequest(item);
  const join = request ? null : inboxJoinRequest(item);
  const snippet = role
    ? null
    : request
      ? request.message && `“${request.message}”`
      : payloadSnippet(item.payload_json);
  // A mention or reply opens on its comment: the page opens Comments for a #comment- link.
  const comment = inboxComment(item);
  const href = inboxHref(item, workspacePath(workspace.slug));
  const prefetch = useIntentPrefetch(platformHref(item) ? null : href);
  // A custom agent writing to the person first: its name and icon, and a click that opens the conversation.
  const agentMessage =
    item.kind === "agent_message"
      ? (parseJsonField(item.payload_json) as {
          /** Null for Easel Agent (a private reply to a mention). */
          agentId?: string | null;
          agentName?: string;
          agentIcon?: string | null;
          threadId?: string;
        } | null)
      : null;
  const unread = !item.read_at;
  const toggleRead = unread ? onMarkRead : onMarkUnread;
  // Every row has the same button, so its name says which notification it acts on.
  const subject = item.page_title || item.global_name || item.username || "notification";
  const toggleLabel = `${unread ? "Mark as read" : "Mark as unread"}: ${subject}`;
  // The buttons give way to the answer, so focus goes back to the row rather than the page.
  const answered = () => {
    (onAnswered ?? onMarkRead)?.(item);
    requestAnimationFrame(() => linkRef.current?.focus());
  };
  if (PLATFORM_KINDS.has(item.kind))
    return (
      <PlatformInboxRow
        item={item as PlatformItem}
        href={href}
        onOpen={onOpen}
        onMarkRead={onMarkRead}
        onMarkUnread={onMarkUnread}
        onAnswered={answered}
      />
    );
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
      <div className="group relative">
        <Link
          ref={linkRef}
          href={href}
          prefetch={false}
          {...prefetch}
          onClick={(event) => {
            onOpen(item, event);
            if (agentMessage?.agentId || agentMessage?.threadId) {
              event.preventDefault();
              openAgent({
                ...(agentMessage.agentId ? { agentId: agentMessage.agentId } : {}),
                threadId: agentMessage.threadId,
              });
              return;
            }
            const plain =
              event.button === 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey;
            if (!plain || !comment || !item.page_id || pathname.split("/")[1] !== item.page_id)
              return;
            // The page is already open, so following the link would only change the hash:
            // open Comments on that comment instead.
            event.preventDefault();
            if (location.hash !== `#comment-${comment.commentId}`)
              history.pushState(null, "", href);
            openPanel("comments");
            requestComment({
              kind: "focus",
              pageId: item.page_id,
              threadId: comment.threadId ?? comment.commentId,
            });
          }}
          className="easel-hover flex gap-2.5 rounded-[6px] px-2 py-2.5 hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
        >
          {agentMessage ? (
            agentMessage.agentId ? (
              <AgentIcon icon={agentMessage.agentIcon} size={26} seed={agentMessage.agentId} />
            ) : (
              <EaselAgentFace size={26} className="shrink-0 text-[var(--text-secondary)]" />
            )
          ) : (
            <Avatar
              name={item.global_name || item.username || "Easel"}
              src={item.avatar_url}
              userId={item.actor_id ?? "system"}
              size={26}
            />
          )}
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block break-words text-[14px] leading-[20px] transition-colors duration-[var(--dur-fade)] ease-[var(--ease-out)]",
                unread ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
              )}
            >
              <span className="font-medium text-[var(--text-primary)]">
                {agentMessage?.agentName ?? (item.global_name || item.username || "Easel")}
              </span>{" "}
              {LABELS[item.kind] ?? item.kind.replace(/_/g, " ")}
              {role ? ` as ${role}` : ""}
            </span>
            {item.page_title ? (
              <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                <PageIcon icon={parseJsonField(item.page_icon) as PageIconValue} size={14} />
                <span className="truncate">{item.page_title}</span>
              </span>
            ) : null}
            {snippet ? (
              <span className="mt-0.5 block truncate text-[13px] leading-[18px] text-[var(--text-secondary)]">
                {snippet}
              </span>
            ) : null}
          </span>
          <span className="flex h-5 shrink-0 items-center gap-1.5">
            <Timestamp iso={item.created_at} className="text-[12px] text-[var(--text-secondary)]" />
            {/* Always there, so times stay on one edge whether or not a row is unread. */}
            <span
              className={cn(
                "h-2 w-2 rounded-full transition-colors duration-[var(--dur-fade)] ease-[var(--ease-out)]",
                unread && "bg-[var(--accent)]",
              )}
              role={unread ? "img" : undefined}
              aria-label={unread ? "Unread" : undefined}
            />
          </span>
        </Link>
        {request ? (
          <InboxAccessRequestActions
            request={request}
            name={item.global_name || item.username || "Someone"}
            onAnswered={answered}
          />
        ) : join && item.actor_id ? (
          <InboxJoinRequestActions
            join={join}
            userId={item.actor_id}
            name={item.global_name || item.username || "Someone"}
            onAnswered={answered}
          />
        ) : null}
        {toggleRead ? (
          <Tooltip label={unread ? "Mark as read" : "Mark as unread"} side="top">
            <button
              type="button"
              aria-label={toggleLabel}
              onClick={() => toggleRead(item)}
              className={cn(
                iconButtonClass,
                "easel-hover-reveal absolute right-1.5 top-2 h-6 w-6 bg-[var(--bg-primary)] text-[var(--text-secondary)] shadow-[var(--shadow-popover)] hover:bg-[var(--bg-secondary)] [@media(pointer:coarse)]:hidden",
              )}
            >
              {unread ? <MailOpen size={14} /> : <Mail size={14} />}
            </button>
          </Tooltip>
        ) : null}
      </div>
    </EntriesContextMenu>
  );
}

/**
 * Approve or deny right in the Inbox. The answer shows in place of the buttons; it comes
 * from the request as it is now, so a request someone else answered says so too.
 */
function InboxAccessRequestActions({
  request,
  name,
  onAnswered,
}: {
  request: InboxAccessRequest;
  name: string;
  onAnswered: () => void;
}) {
  const [state, setState] = useState<{ status: AccessRequestStatus; role: string | null }>({
    status: request.status,
    role: null,
  });
  if (state.status !== "pending")
    return (
      <p className="flex items-center gap-1.5 pb-2 pl-[44px] pr-2 text-[13px] text-[var(--text-secondary)]">
        {state.status === "granted" ? (
          <>
            <Check size={14} aria-hidden />
            Approved{state.role ? ` · ${roleLabel(state.role)}` : ""}
          </>
        ) : (
          "Denied"
        )}
      </p>
    );
  return (
    <AccessRequestActions
      requestId={request.id}
      name={name}
      guest={request.guest}
      className="pb-2 pl-[44px] pr-2"
      onResolved={(status, role) => {
        setState({ status, role });
        if (status !== "pending") onAnswered();
      }}
    />
  );
}

/** Add someone who asked to join a closed teamspace, right from the Inbox, with Undo. */
function InboxJoinRequestActions({
  join,
  userId,
  name,
  onAnswered,
}: {
  join: InboxJoinRequest;
  userId: string;
  name: string;
  onAnswered: () => void;
}) {
  const { toast } = useToast();
  const [member, setMember] = useState(join.member);
  const [busy, setBusy] = useState(false);
  const url = `/api/teamspaces/${join.teamspaceId}/members/${userId}`;
  if (member)
    return (
      <p className="flex items-center gap-1.5 pb-2 pl-[44px] pr-2 text-[13px] text-[var(--text-secondary)]">
        <Check size={14} aria-hidden />
        In the teamspace
      </p>
    );
  const add = async () => {
    setBusy(true);
    try {
      await apiPut(url, { role: join.role });
      setMember(true);
      onAnswered();
      toast(`Added ${name} to the teamspace`, {
        action: {
          label: "Undo",
          onClick: () =>
            void apiDelete(url)
              .then(() => setMember(false))
              .catch(() => toast(`Couldn’t remove ${name}`, { tone: "error" })),
        },
      });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : `Couldn’t add ${name}`, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-1 pb-2 pl-[44px] pr-2">
      <Button
        size="xs"
        variant="primary"
        loading={busy}
        onClick={() => void add()}
        className="px-2 [@media(pointer:coarse)]:h-9"
        aria-label={`Add ${name} to the teamspace`}
      >
        Add to teamspace
      </Button>
    </div>
  );
}

export function InboxList({ notifications }: { notifications: InboxItem[] }) {
  const [items, setItems] = useState(notifications);
  const [tab, setTab] = useState<InboxFilter>("unread");
  // Requests answered here stay in Unread until the view changes, showing their answer.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const shown = tab === "unread" ? items.filter((i) => !i.read_at || answered.has(i.id)) : items;
  const apply = useCallback((ids?: string[]) => setItems((prev) => markInboxRead(prev, ids)), []);
  const applyUnread = useCallback(
    (ids: string[]) => setItems((prev) => markInboxUnread(prev, ids)),
    [],
  );
  const { markAllRead, markRead, markUnread } = useInboxActions(apply, applyUnread);
  const unreadTotal = countUnread(items);

  return (
    <div>
      <div className="mb-3 flex items-center gap-0.5">
        {(["unread", "all"] as const).map((t) => (
          <button
            type="button"
            key={t}
            onClick={() => {
              setTab(t);
              setAnswered(new Set());
            }}
            aria-pressed={tab === t}
            className={cn(
              "easel-hover flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[14px]",
              tab === t
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
            )}
          >
            {t === "unread" ? "Unread" : "All"}
            {t === "unread" && unreadTotal ? (
              <span className="text-[12px] font-normal tabular-nums text-[var(--text-secondary)]">
                {unreadTotal}
              </span>
            ) : null}
          </button>
        ))}
        <Button
          size="sm"
          variant="subtle"
          className="ml-auto"
          disabled={!unreadTotal}
          onClick={() => void markAllRead(items.filter((i) => !i.read_at).map((i) => i.id))}
        >
          <CheckCheck size={14} aria-hidden />
          Mark all as read
        </Button>
      </div>

      {shown.length ? (
        shown.map((n) => (
          <InboxRow
            key={n.id}
            item={n}
            onOpen={(item) => void markRead(item, sameThreadUnread(items, item))}
            onMarkRead={(item) => void markRead(item)}
            onMarkUnread={(item) => void markUnread(item)}
            onAnswered={(item) => {
              setAnswered((prev) => new Set(prev).add(item.id));
              void markRead(item);
            }}
          />
        ))
      ) : (
        <div className="easel-fade">
          <EmptyState
            icon={<Inbox size={20} />}
            title={tab === "unread" ? "You’re all caught up" : "No notifications yet"}
            description={
              tab === "unread" && items.length
                ? "Nothing new since you last looked."
                : "Mentions, comment replies, access requests and workspace updates land here."
            }
            action={
              tab === "unread" && items.length ? (
                <Button size="sm" variant="outline" onClick={() => setTab("all")}>
                  Show read notifications
                </Button>
              ) : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
