"use client";

import { cn } from "@/lib/cn";
import type { InboxItem } from "@/lib/inbox";
import { christmasActive } from "@/lib/themes";
import { Check, Mail, MailOpen, Sparkles, X } from "@/ui/icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  type Approved,
  DeclineDialog,
  type ReviewableRequest,
  approveRequest,
  reviewError,
} from "../admin/request-actions";
import { Avatar } from "../avatar";
import { Button, iconButtonClass } from "../button";
import { Timestamp } from "../comments/timestamp";
import { refreshTenancyStatus } from "../onboarding/tenancy-status";
import { WorkspaceIcon } from "../onboarding/workspace-icon";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { useTheme } from "./providers";

export const PLATFORM_KINDS = new Set([
  "workspace_request",
  "workspace_approved",
  "workspace_declined",
  "theme_promo",
]);

type RequestState = {
  id: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  automatic: boolean;
  reviewerName: string | null;
  workspaceId: string | null;
  slug: string;
};

export type PlatformItem = InboxItem & {
  platform?: boolean;
  workspace_request?: RequestState;
  approved_workspace?: { slug: string; name: string; status: string };
};

const payloadOf = (item: InboxItem): Record<string, unknown> => {
  const raw = item.payload_json;
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  try {
    const value = JSON.parse(String(raw));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * A workspace request (for platform admins, with Approve and Decline right here) or the answer
 * to one (for the person who asked). They belong to no workspace, so they show in every Inbox.
 */
export function PlatformInboxRow({
  item,
  href,
  onOpen,
  onMarkRead,
  onMarkUnread,
  onAnswered,
}: {
  item: PlatformItem;
  href: string;
  onOpen: (item: InboxItem, event: React.MouseEvent) => void;
  onMarkRead?: (item: InboxItem) => void;
  onMarkUnread?: (item: InboxItem) => void;
  onAnswered: () => void;
}) {
  const payload = payloadOf(item);
  const { preference, setTheme } = useTheme();
  const { toast } = useToast();
  const name = text(payload.name) || "a workspace";
  const unread = !item.read_at;
  const toggleRead = unread ? onMarkRead : onMarkUnread;

  let icon: React.ReactNode;
  let line: React.ReactNode;
  let detail: React.ReactNode = null;
  if (item.kind === "workspace_request") {
    const who = item.global_name || item.username || text(payload.requester) || "Someone";
    icon = <Avatar name={who} src={item.avatar_url} userId={item.actor_id ?? "system"} size={26} />;
    line = (
      <>
        <span className="font-medium text-[var(--text-primary)]">{who}</span> asked for a workspace
      </>
    );
    detail = (
      <>
        <span className="block truncate">
          {name} · /w/{text(payload.slug)}
          {payload.guildName ? ` · ${text(payload.guildName)}` : ""}
        </span>
        {payload.message ? <span className="block truncate">“{text(payload.message)}”</span> : null}
      </>
    );
  } else if (item.kind === "workspace_approved") {
    const ws = item.approved_workspace;
    icon = <WorkspaceIcon name={ws?.name ?? name} iconFileId={null} size={26} />;
    line = (
      <>
        Your workspace{" "}
        <span className="font-medium text-[var(--text-primary)]">{ws?.name ?? name}</span> is ready
      </>
    );
    detail =
      ws && ws.status !== "active"
        ? `It has been ${ws.status} since.`
        : `/w/${ws?.slug ?? text(payload.slug)}${payload.automatic ? " · approved automatically" : ""}`;
  } else if (item.kind === "theme_promo") {
    icon = (
      <span
        aria-hidden
        className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-text)]"
      >
        <Sparkles size={14} />
      </span>
    );
    line = (
      <span className="font-medium text-[var(--text-primary)]">
        {text(payload.title) || "Try the Christmas theme"}
      </span>
    );
    detail = text(payload.body) || "A snowy, evergreen look for the season.";
  } else {
    icon = (
      <span
        aria-hidden
        className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-tertiary)]"
      >
        <X size={14} />
      </span>
    );
    line = (
      <>
        Your request for <span className="font-medium text-[var(--text-primary)]">{name}</span> was
        declined
      </>
    );
    detail = payload.note ? `“${text(payload.note)}”` : null;
  }

  const external = item.kind !== "workspace_request";
  const tryTheme = () => {
    if (unread) onMarkRead?.(item);
    if (!christmasActive()) {
      toast("The Christmas theme has ended");
      return;
    }
    if (preference !== "christmas") setTheme("christmas");
    toast("Christmas theme on. Change it any time in Settings.");
  };
  const rowClass =
    "easel-hover flex gap-2.5 rounded-[6px] px-2 py-2.5 hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]";
  const body = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block break-words text-[14px] leading-[20px] transition-colors duration-[var(--dur-fade)] ease-[var(--ease-out)]",
            unread ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
          )}
        >
          {line}
        </span>
        {detail ? (
          <span className="mt-0.5 block text-[13px] leading-[18px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
            {detail}
          </span>
        ) : null}
      </span>
      <span className="flex h-5 shrink-0 items-center gap-1.5">
        <Timestamp iso={item.created_at} className="text-[12px] text-[var(--text-secondary)]" />
        <span
          className={cn(
            "h-2 w-2 rounded-full transition-colors duration-[var(--dur-fade)] ease-[var(--ease-out)]",
            unread && "bg-[var(--accent)]",
          )}
          role={unread ? "img" : undefined}
          aria-label={unread ? "Unread" : undefined}
        />
      </span>
    </>
  );

  return (
    <div className="group relative">
      {item.kind === "theme_promo" ? (
        <button type="button" onClick={tryTheme} className={cn(rowClass, "w-full text-left")}>
          {body}
        </button>
      ) : external ? (
        // Another workspace (or /welcome) is a different app shell, so it loads in full.
        <a href={href} onClick={(event) => onOpen(item, event)} className={rowClass}>
          {body}
        </a>
      ) : (
        <Link
          href={href}
          prefetch={false}
          onClick={(event) => onOpen(item, event)}
          className={rowClass}
        >
          {body}
        </Link>
      )}
      {item.kind === "workspace_request" && item.workspace_request ? (
        <RequestActions
          request={{
            id: item.workspace_request.id,
            name,
            slug: text(payload.slug),
            guildName: text(payload.guildName) || null,
          }}
          state={item.workspace_request}
          onAnswered={onAnswered}
        />
      ) : item.kind === "workspace_approved" &&
        (item.approved_workspace?.status ?? "active") === "active" ? (
        <div className="flex items-center gap-1 pb-2 pl-[44px] pr-2">
          <Button
            size="xs"
            variant="primary"
            className="px-2 [@media(pointer:coarse)]:h-9"
            onClick={() => {
              onMarkRead?.(item);
              window.location.assign(href);
            }}
          >
            Open workspace
          </Button>
        </div>
      ) : item.kind === "theme_promo" ? (
        <div className="flex items-center gap-1 pb-2 pl-[44px] pr-2">
          <Button
            size="xs"
            variant="primary"
            className="px-2 [@media(pointer:coarse)]:h-9"
            onClick={tryTheme}
          >
            {preference === "christmas" ? "Theme is on" : "Try it"}
          </Button>
        </div>
      ) : null}
      {toggleRead ? (
        <Tooltip label={unread ? "Mark as read" : "Mark as unread"} side="top">
          <button
            type="button"
            aria-label={`${unread ? "Mark as read" : "Mark as unread"}: ${name}`}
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
  );
}

const STATE_LABEL = (state: RequestState): string =>
  state.status === "approved"
    ? state.automatic
      ? "Approved automatically"
      : `Approved${state.reviewerName ? ` by ${state.reviewerName}` : ""}`
    : state.status === "rejected"
      ? `Declined${state.reviewerName ? ` by ${state.reviewerName}` : ""}`
      : state.status === "withdrawn"
        ? "Withdrawn by the requester"
        : "Waiting for review";

/** Approve in one click with the default limits, or decline with a reason, in the Inbox. */
function RequestActions({
  request,
  state: initial,
  onAnswered,
}: {
  request: ReviewableRequest;
  state: RequestState;
  onAnswered: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState<ReviewableRequest | null>(null);

  const settle = (next: Partial<RequestState>) => {
    setState((prev) => ({ ...prev, ...next }));
    onAnswered();
    void refreshTenancyStatus();
  };

  const approve = async () => {
    setBusy(true);
    try {
      const result: Approved = await approveRequest(request.id);
      settle({ status: "approved", reviewerName: "you", workspaceId: result.workspaceId });
      toast(`Created ${result.name}`, {
        tone: "success",
        action: {
          label: "View",
          onClick: () => router.push(`/admin/workspaces/${result.workspaceId}`),
        },
      });
    } catch (e) {
      const error = reviewError(e);
      if (error.reason === "handled" && error.status)
        settle({ status: error.status as RequestState["status"], reviewerName: null });
      toast(error.message, {
        tone: "error",
        action:
          error.reason === "slug_taken"
            ? {
                label: "Review",
                onClick: () => router.push(`/admin/requests?status=pending#request-${request.id}`),
              }
            : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  if (state.status !== "pending")
    return (
      <p className="flex items-center gap-1.5 pb-2 pl-[44px] pr-2 text-[13px] text-[var(--text-secondary)]">
        {state.status === "approved" ? <Check size={14} aria-hidden /> : null}
        {STATE_LABEL(state)}
      </p>
    );
  return (
    <div className="flex items-center gap-1 pb-2 pl-[44px] pr-2">
      <Button
        size="xs"
        variant="primary"
        loading={busy}
        onClick={() => void approve()}
        className="px-2 [@media(pointer:coarse)]:h-9"
        aria-label={`Approve ${request.name}`}
      >
        Approve
      </Button>
      <Button
        size="xs"
        variant="subtle"
        disabled={busy}
        onClick={() => setDeclining(request)}
        className="px-2 [@media(pointer:coarse)]:h-9"
        aria-label={`Decline ${request.name}`}
      >
        Decline…
      </Button>
      <DeclineDialog
        request={declining}
        onOpenChange={(open) => !open && setDeclining(null)}
        onDeclined={() => {
          settle({ status: "rejected", reviewerName: "you" });
          toast("Request declined");
        }}
        onError={(_r, error) => {
          if (error.reason === "handled" && error.status) {
            setDeclining(null);
            settle({ status: error.status as RequestState["status"], reviewerName: null });
          }
        }}
      />
    </div>
  );
}
