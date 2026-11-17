"use client";

import { cn } from "@/lib/cn";
import { ApiError, apiPost } from "@/lib/fetcher";
import { type SwitcherWorkspace, pausedNote } from "@/lib/membership-labels";
import { workspacePath } from "@/lib/paths";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Link2,
  Plus,
  ShieldCheck,
  X,
} from "@/ui/icons";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { RequestWorkspaceHost } from "./request-dialog";
import { SwitchAccount } from "./switch-account";
import {
  type MyRequest,
  type PlatformNotice,
  openRequestWorkspace,
  parsePayload,
  patchTenancyStatus,
  refreshTenancyStatus,
  useTenancyStatus,
} from "./tenancy-status";
import { WorkspaceIcon } from "./workspace-icon";

const MAX_NOTICES = 3;

const SECTION_LABEL = "mb-2 text-[12px] font-medium text-[var(--text-secondary)]";

/** Why a workspace in the list can't be opened, in a sentence that says what to do. */
export function statusNote(w: SwitcherWorkspace): string {
  if (w.status === "suspended")
    return "Suspended by the platform admins. Nothing is lost; it opens again once they restore it.";
  if (w.status === "deleted")
    return "Deleted by the platform admins. Ask its owner if you think this is a mistake.";
  if (w.membershipStatus === "active") return "";
  switch (w.membershipReason) {
    case "no_mapped_role":
      return "Ask a server admin for a Discord role that grants access.";
    case "member_quota":
      return "The workspace is full. You’re in as soon as a seat frees up.";
    case "left_guild":
      return "Rejoin its Discord server to get access back.";
    case "left_workspace":
      return "You left this workspace. Ask for a new invite link to rejoin.";
    case "removed_by_admin":
      return "An admin removed your access.";
    case "suspended_by_operator":
      return "Your access is suspended.";
    default:
      return pausedNote(w) ?? "Your access is paused.";
  }
}

const errorMessage = (e: unknown): string =>
  e instanceof ApiError ? e.message : "Couldn’t reach Easel. Check your connection and try again.";

export function Welcome({
  name,
  enabled,
  unavailable,
  workspaces,
  requests: initialRequests,
  notices: initialNotices,
  reviewCount,
}: {
  name: string;
  enabled: boolean;
  unavailable: string | null;
  workspaces: SwitcherWorkspace[];
  requests: MyRequest[];
  notices: PlatformNotice[];
  reviewCount: number | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  // Hidden as soon as they are withdrawn, whether or not the status has loaded yet.
  const [withdrawn, setWithdrawn] = useState<Set<string>>(new Set());
  // People here usually have nothing else open, so look for an answer more often.
  const status = useTenancyStatus(15_000);
  const requests = (status?.requests ?? initialRequests).filter((r) => !withdrawn.has(r.id));
  const notices = (status?.notifications ?? initialNotices).filter(
    (n) =>
      n.kind !== "workspace_request" &&
      !dismissed.has(n.id) &&
      // An approval for a workspace that has since been suspended or deleted has nothing to open;
      // the workspace list says why instead.
      !(
        n.kind === "workspace_approved" &&
        n.approved_workspace &&
        n.approved_workspace.status !== "active"
      ),
  );

  // A new workspace (an approval) needs the server's list, so refresh when the answers change.
  const answered = requests
    .filter((r) => r.status !== "pending")
    .map((r) => r.id)
    .join();
  const firstAnswered = useRef(answered);
  useEffect(() => {
    if (answered !== firstAnswered.current) {
      firstAnswered.current = answered;
      router.refresh();
    }
  }, [answered, router]);

  const markRead = (ids: string[]) => {
    setDismissed((prev) => new Set([...prev, ...ids]));
    void apiPost("/api/onboarding/notifications/read", { ids })
      .then(() =>
        patchTenancyStatus((s) => ({
          ...s,
          notifications: s.notifications.filter((n) => !ids.includes(n.id)),
        })),
      )
      .catch(() => {});
  };

  const withdraw = async (id: string) => {
    setBusy(id);
    try {
      await apiPost(`/api/onboarding/requests/${id}/withdraw`);
      setWithdrawn((prev) => new Set(prev).add(id));
      patchTenancyStatus((s) => ({ ...s, requests: s.requests.filter((r) => r.id !== id) }));
      toast("Request withdrawn");
    } catch (e) {
      toast(errorMessage(e), { tone: "error" });
    } finally {
      setBusy(null);
      void refreshTenancyStatus();
    }
  };

  const open = workspaces.filter((w) => !statusNote(w));
  const blocked = workspaces.filter((w) => statusNote(w));
  const pending = requests.filter((r) => r.status === "pending");
  const declined = requests.filter(
    (r) =>
      r.status === "rejected" &&
      !notices.some((n) => parsePayload(n.payload_json).requestId === r.id),
  );
  const unavailableWs = useMemo(
    () => (unavailable ? workspaces.find((w) => w.slug === unavailable) : undefined),
    [unavailable, workspaces],
  );

  const subtitle = !enabled
    ? open.length
      ? "Pick a workspace to open."
      : "You’re not in a workspace yet. Open an invite link from a workspace admin to join one."
    : open.length
      ? "Pick a workspace to open, or ask for a new one."
      : pending.length
        ? "Your workspace request is waiting for review. This page updates when it’s answered."
        : "Join a workspace with an invite link, or ask for your own.";

  return (
    <div>
      {/* Only the greeting is staged in; the lists below fill in as data arrives. */}
      <div className="easel-arrive">
        <span
          aria-hidden
          className="mb-6 flex h-10 w-10 items-center justify-center rounded-[8px] bg-[var(--accent-fill)] text-[18px] font-semibold text-white"
        >
          E
        </span>
        <h1 className="text-[28px] font-semibold leading-[34px] tracking-[-0.01em] [overflow-wrap:anywhere] [text-wrap:balance]">
          Welcome, {name}
        </h1>
        <p className="mt-1.5 text-[16px] leading-[24px] text-[var(--text-secondary)] [text-wrap:pretty]">
          {subtitle}
        </p>
      </div>

      {unavailableWs && statusNote(unavailableWs) ? (
        <Callout tone="warning" icon={<AlertCircle size={16} />} className="mt-6">
          <span className="font-medium">{unavailableWs.name}</span> can’t be opened right now.{" "}
          {statusNote(unavailableWs)}
        </Callout>
      ) : null}

      {notices.length ? (
        <div className="mt-6 flex flex-col gap-2" aria-live="polite">
          {notices.slice(0, MAX_NOTICES).map((n) => (
            <NoticeCard key={n.id} notice={n} onDismiss={() => markRead([n.id])} />
          ))}
          {notices.length > 1 ? (
            <div className="flex items-center justify-between gap-3 px-1 text-[13px] text-[var(--text-secondary)]">
              <span>
                {notices.length > MAX_NOTICES
                  ? `${notices.length - MAX_NOTICES} more ${notices.length - MAX_NOTICES === 1 ? "update" : "updates"}`
                  : ""}
              </span>
              <button
                type="button"
                onClick={() => markRead(notices.map((n) => n.id))}
                className="easel-hover h-6 rounded-[6px] px-1.5 font-medium hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                Dismiss all
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {reviewCount !== null ? (
        <Link
          href="/admin"
          className="easel-hover mt-6 flex items-center gap-3 rounded-[8px] border border-[var(--border)] px-3 py-2.5 hover:bg-[var(--bg-hover)]"
        >
          <ShieldCheck size={16} aria-hidden className="shrink-0 text-[var(--text-secondary)]" />
          <span className="min-w-0 flex-1 text-[14px] font-medium">Admin console</span>
          {reviewCount > 0 ? (
            <span className="text-[13px] text-[var(--accent-text)]">{reviewCount} to review</span>
          ) : null}
          <ArrowUpRight size={14} aria-hidden className="text-[var(--text-tertiary)]" />
        </Link>
      ) : null}

      <section className="mt-10">
        <h2 className={SECTION_LABEL}>Your workspaces</h2>
        {open.length ? (
          <div className="flex flex-col">
            {open.map((w) => (
              <WorkspaceRow key={w.id} w={w} />
            ))}
          </div>
        ) : (
          <div className="rounded-[8px] bg-[var(--bg-hover)] px-4 py-3 text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
            <span className="mb-1 flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <Link2 size={14} aria-hidden /> Have an invite link?
            </span>
            Open it in this browser and you’ll join that workspace straight away.
          </div>
        )}
        {blocked.length ? (
          <div className="mt-2 flex flex-col">
            {blocked.map((w) => (
              <WorkspaceRow key={w.id} w={w} />
            ))}
          </div>
        ) : null}
      </section>

      {enabled ? (
        <section className="mt-10">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className={cn(SECTION_LABEL, "mb-0")}>New workspace</h2>
          </div>
          {pending.length || declined.length ? (
            <div className="mb-3 flex flex-col gap-2">
              {pending.map((r) => (
                <RequestRow
                  key={r.id}
                  request={r}
                  busy={busy === r.id}
                  onWithdraw={() => void withdraw(r.id)}
                />
              ))}
              {declined.map((r) => (
                <RequestRow key={r.id} request={r} busy={false} />
              ))}
            </div>
          ) : null}
          {pending.length >= 3 ? (
            <p className="text-[13px] text-[var(--text-secondary)]">
              You can have three requests waiting at once. Withdraw one to ask for another.
            </p>
          ) : (
            <button
              type="button"
              onClick={openRequestWorkspace}
              className="easel-hover flex w-full items-center gap-3 rounded-[8px] border border-dashed border-[var(--border-strong)] px-4 py-3 text-left hover:bg-[var(--bg-hover)]"
            >
              <span
                aria-hidden
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent-bg)] text-[var(--accent)]"
              >
                <Plus size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium leading-5">Request a workspace</span>
                <span className="block text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
                  Pick a name and an address. You become the owner once a platform admin approves
                  it. Works with or without a Discord server.
                </span>
              </span>
            </button>
          )}
        </section>
      ) : (
        <p className="mt-8 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
          New workspaces aren’t open yet. Check back soon.
        </p>
      )}

      <footer className="mt-12 flex min-w-0 items-center gap-1.5 border-t border-[var(--border)] pt-4 text-[13px] text-[var(--text-secondary)]">
        <span className="min-w-0 truncate">Signed in as {name}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0">
          <SwitchAccount redirectTo="/welcome" />
        </span>
      </footer>
      <RequestWorkspaceHost />
    </div>
  );
}

function Callout({
  tone,
  icon,
  className,
  children,
  action,
}: {
  tone: "success" | "warning" | "neutral";
  icon: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-2 rounded-[8px] px-3.5 py-3 text-[14px] leading-[20px]",
        tone === "success"
          ? "bg-[var(--color-bg-green)]"
          : tone === "warning"
            ? "bg-[var(--color-bg-orange)]"
            : "bg-[var(--bg-hover)]",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 shrink-0",
          tone === "success" ? "text-[var(--color-text-green)]" : "text-[var(--text-secondary)]",
        )}
      >
        {icon}
      </span>
      <div className="min-w-[200px] flex-1 [overflow-wrap:anywhere] [text-wrap:pretty]">
        {children}
      </div>
      {action ? (
        <div className="flex w-full shrink-0 items-center justify-end gap-1 sm:w-auto">
          {action}
        </div>
      ) : null}
    </div>
  );
}

function NoticeCard({ notice, onDismiss }: { notice: PlatformNotice; onDismiss: () => void }) {
  const payload = parsePayload(notice.payload_json);
  const name = String(payload.name ?? "your workspace");
  if (notice.kind === "workspace_approved") {
    const slug = notice.approved_workspace?.slug ?? String(payload.slug ?? "");
    return (
      <Callout
        tone="success"
        icon={<CheckCircle2 size={16} />}
        action={
          <>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                onDismiss();
                window.location.assign(workspacePath(slug));
              }}
            >
              Open workspace
            </Button>
            <Button size="icon" variant="subtle" aria-label="Dismiss" onClick={onDismiss}>
              <X size={14} />
            </Button>
          </>
        }
      >
        <span className="font-medium">Your workspace {name} is ready.</span>{" "}
        <span className="text-[var(--text-secondary)]">You’re its owner, at /w/{slug}.</span>
      </Callout>
    );
  }
  return (
    <Callout
      tone="neutral"
      icon={<AlertCircle size={16} />}
      action={
        <>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onDismiss();
              openRequestWorkspace();
            }}
          >
            Ask again
          </Button>
          <Button size="icon" variant="subtle" aria-label="Dismiss" onClick={onDismiss}>
            <X size={14} />
          </Button>
        </>
      }
    >
      <span className="font-medium">Your request for {name} was declined.</span>
      {payload.note ? (
        <span className="mt-0.5 block text-[var(--text-secondary)]">“{String(payload.note)}”</span>
      ) : null}
    </Callout>
  );
}

function RequestRow({
  request: r,
  busy,
  onWithdraw,
}: {
  request: MyRequest;
  busy: boolean;
  onWithdraw?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[8px] border border-[var(--border)] px-3 py-2.5">
      <span
        aria-hidden
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-dashed border-[var(--border-strong)] text-[var(--text-tertiary)]"
      >
        {r.status === "pending" ? <Clock size={15} /> : <X size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium leading-[20px]">
          {r.name} <span className="font-normal text-[var(--text-secondary)]">/w/{r.slug}</span>
        </div>
        <div
          suppressHydrationWarning
          className="text-[13px] leading-[18px] text-[var(--text-secondary)] [overflow-wrap:anywhere]"
        >
          {r.status === "pending"
            ? `Waiting for approval · sent ${relativeTime(r.createdAt)}${r.guildName ? ` · ${r.guildName}` : ""}`
            : `Declined${r.reviewNote ? `: “${r.reviewNote}”` : ""}`}
        </div>
      </div>
      {onWithdraw ? (
        <Button size="sm" variant="subtle" loading={busy} onClick={onWithdraw}>
          Withdraw
        </Button>
      ) : null}
    </div>
  );
}

function WorkspaceRow({ w }: { w: SwitcherWorkspace }) {
  const note = statusNote(w);
  const open = !note;
  const body = (
    <>
      <WorkspaceIcon name={w.name} iconFileId={w.iconFileId} guildIcon={w.guildIcon} size={32} />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-[14px] font-medium leading-[20px]",
            !open && "text-[var(--text-secondary)]",
          )}
        >
          {w.name}
        </span>
        <span
          className={cn(
            "block text-[13px] leading-[18px] text-[var(--text-secondary)]",
            open && "truncate",
          )}
        >
          {open ? `/w/${w.slug}` : note}
        </span>
      </span>
      {open ? (
        <ArrowUpRight size={16} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
      ) : null}
    </>
  );
  return open ? (
    <a
      href={workspacePath(w.slug)}
      className="easel-hover -mx-2 flex items-center gap-3 rounded-[6px] px-2 py-2 hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
    >
      {body}
    </a>
  ) : (
    <div className="-mx-2 flex items-start gap-3 rounded-[6px] px-2 py-2 opacity-90">{body}</div>
  );
}
