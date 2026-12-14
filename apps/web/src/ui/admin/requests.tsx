"use client";

import { cn } from "@/lib/cn";
import { workspacePath } from "@/lib/paths";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  Inbox,
  MoreHorizontal,
  Pencil,
  X,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { WorkspaceIcon } from "../onboarding/workspace-icon";
import { useAdminCan } from "./access";
import { Badge, FilterTabs, When } from "./common";
import type { Quotas } from "./quota-fields";
import {
  ApproveDialog,
  DeclineDialog,
  type ReviewableRequest,
  approveRequest,
  reviewError,
} from "./request-actions";
import { SearchForm } from "./search-form";

export type RequestRow = {
  id: string;
  guild_name: string | null;
  guild_icon: string | null;
  discord_guild_id: string | null;
  requested_by: string;
  requested_name: string;
  requested_slug: string;
  requester_relation: string | null;
  message: string | null;
  status: string;
  review_note: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  reviewer_name: string | null;
  workspace_id: string | null;
  workspace_slug: string | null;
  created_at: string;
  username: string | null;
  global_name: string | null;
  avatar_url: string | null;
  requester_workspaces: number;
  slug_free: number;
};

const STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Declined" },
  { value: "withdrawn", label: "Withdrawn" },
];

const EMPTY_COPY: Record<string, { title: string; description: string }> = {
  pending: {
    title: "Nothing to review",
    description:
      "New requests show up here and in your Inbox. Turn on automatic approval on the overview if you’d rather not review every one.",
  },
  approved: {
    title: "No approved requests",
    description: "Requests you approve are listed here with a link to their workspace.",
  },
  rejected: {
    title: "No declined requests",
    description: "Requests you decline are listed here with the reason you gave.",
  },
  withdrawn: {
    title: "No withdrawn requests",
    description: "Requests the requester took back are listed here.",
  },
};

export function RequestTabs({
  status,
  counts,
  q,
}: {
  status: string;
  counts: Record<string, number>;
  q?: string;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <FilterTabs
        label="Request status"
        tabs={STATUSES.map((s) => ({
          label: s.label,
          count: counts[s.value] ?? 0,
          href: `/admin/requests?status=${s.value}${q ? `&q=${encodeURIComponent(q)}` : ""}`,
          active: s.value === status,
        }))}
      />
      <SearchForm
        action="/admin/requests"
        q={q}
        hidden={{ status }}
        placeholder="Name, address, server or person"
        label="Search requests"
      />
    </div>
  );
}

const reviewable = (r: RequestRow): ReviewableRequest => ({
  id: r.id,
  name: r.requested_name,
  slug: r.requested_slug,
  guildName: r.guild_name,
});

export function RequestsList({
  requests,
  status,
  defaults,
  filtered,
}: {
  requests: RequestRow[];
  status: string;
  defaults: Quotas;
  filtered: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ request: ReviewableRequest; slug: boolean } | null>(
    null,
  );
  const [declining, setDeclining] = useState<ReviewableRequest | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);

  useEffect(() => {
    const id = /^#request-(.+)$/.exec(window.location.hash)?.[1];
    if (!id) return;
    setHighlight(id);
    document.getElementById(`request-${id}`)?.scrollIntoView({ block: "center" });
  }, []);

  const done = (id: string) => {
    // The card fades out where it stood, then leaves the list.
    setLeaving((prev) => new Set(prev).add(id));
    window.setTimeout(() => setGone((prev) => new Set(prev).add(id)), 180);
    router.refresh();
  };

  const onError = (r: ReviewableRequest, message: string, reason: string) => {
    if (reason === "handled") done(r.id);
    toast(message, {
      tone: "error",
      action:
        reason === "slug_taken"
          ? { label: "Pick another address", onClick: () => setEditing({ request: r, slug: true }) }
          : undefined,
    });
  };

  const approve = async (r: RequestRow) => {
    setBusy(r.id);
    try {
      const result = await approveRequest(r.id);
      done(r.id);
      toast(`Created ${result.name}`, {
        tone: "success",
        action: {
          label: "View",
          onClick: () => router.push(`/admin/workspaces/${result.workspaceId}`),
        },
      });
    } catch (e) {
      const error = reviewError(e);
      onError(reviewable(r), error.message, error.reason);
    } finally {
      setBusy(null);
    }
  };

  const shown = requests.filter((r) => !gone.has(r.id));
  if (!shown.length)
    return (
      <EmptyState
        icon={status === "pending" ? <CheckCircle2 size={16} /> : <Inbox size={16} />}
        title={filtered ? "No requests match" : EMPTY_COPY[status]!.title}
        description={filtered ? "Try another search." : EMPTY_COPY[status]!.description}
      />
    );

  return (
    <>
      <ul className="flex flex-col gap-3">
        {shown.map((r) =>
          status === "pending" ? (
            <PendingCard
              key={r.id}
              r={r}
              busy={busy === r.id}
              leaving={leaving.has(r.id)}
              highlighted={highlight === r.id}
              onApprove={() => void approve(r)}
              onEdit={() => setEditing({ request: reviewable(r), slug: false })}
              onDecline={() => setDeclining(reviewable(r))}
            />
          ) : (
            <HandledRow key={r.id} r={r} />
          ),
        )}
      </ul>

      <ApproveDialog
        request={editing?.request ?? null}
        focusSlug={editing?.slug}
        defaults={defaults}
        onOpenChange={(open) => !open && setEditing(null)}
        onApproved={(r, result) => {
          done(r.id);
          toast(`Created ${result.name}`, {
            tone: "success",
            action: {
              label: "View",
              onClick: () => router.push(`/admin/workspaces/${result.workspaceId}`),
            },
          });
        }}
        onError={(r, error) => {
          if (error.reason === "handled") {
            setEditing(null);
            done(r.id);
          }
        }}
      />
      <DeclineDialog
        request={declining}
        onOpenChange={(open) => !open && setDeclining(null)}
        onDeclined={(r) => {
          done(r.id);
          toast("Request declined. The requester will see your reason.");
        }}
        onError={(r, error) => {
          if (error.reason === "handled") {
            setDeclining(null);
            done(r.id);
            toast(error.message, { tone: "error" });
          }
        }}
      />
    </>
  );
}

function Requester({ r }: { r: RequestRow }) {
  const name = r.global_name || r.username || "Unknown person";
  return (
    <Link
      href={`/admin/users/${r.requested_by}`}
      className="flex min-w-0 items-center gap-1.5 rounded-[4px] outline-none hover:underline focus-visible:shadow-[var(--shadow-focus)]"
    >
      <Avatar name={name} src={r.avatar_url} userId={r.requested_by} size={18} />
      <span className="truncate">{name}</span>
    </Link>
  );
}

function PendingCard({
  r,
  busy,
  leaving,
  highlighted,
  onApprove,
  onEdit,
  onDecline,
}: {
  r: RequestRow;
  busy: boolean;
  leaving: boolean;
  highlighted: boolean;
  onApprove: () => void;
  onEdit: () => void;
  onDecline: () => void;
}) {
  const slugTaken = !r.slug_free;
  const canReview = useAdminCan("requests.write");
  return (
    <li
      id={`request-${r.id}`}
      className={cn(
        "scroll-mt-24 rounded-[8px] border border-[var(--border)] bg-[var(--bg-primary)] p-4 transition-[box-shadow,opacity,translate] duration-(--dur-fade) ease-(--ease-out)",
        leaving && "pointer-events-none -translate-y-1 opacity-0",
        highlighted && "shadow-[var(--shadow-focus)]",
      )}
    >
      <div className="flex items-start gap-3">
        <WorkspaceIcon
          name={r.requested_name}
          iconFileId={null}
          guildIcon={r.guild_icon}
          size={36}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 className="min-w-0 text-[16px] font-semibold tracking-[-0.01em] [overflow-wrap:anywhere]">
              {r.requested_name}
            </h3>
            <span className="font-mono text-[13px] text-[var(--text-secondary)]">
              /w/{r.requested_slug}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[var(--text-secondary)]">
            <Requester r={r} />
            <span aria-hidden>·</span>
            <span>
              {r.requester_workspaces === 0
                ? "No workspace yet"
                : `In ${r.requester_workspaces} workspace${r.requester_workspaces === 1 ? "" : "s"}`}
            </span>
            <span aria-hidden>·</span>
            <span>
              {r.discord_guild_id
                ? `Discord: ${r.guild_name ?? "a server"}${r.requester_relation ? ` (${r.requester_relation})` : ""}`
                : "Invite links, no Discord"}
            </span>
            <span aria-hidden>·</span>
            <When at={r.created_at} />
          </div>
          {r.message ? (
            <p className="mt-2 rounded-[6px] bg-[var(--bg-hover)] px-3 py-2 text-[14px] leading-[20px] [overflow-wrap:anywhere]">
              {r.message}
            </p>
          ) : null}
          {slugTaken ? (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] text-[var(--danger-text)]">
              <AlertTriangle size={14} aria-hidden />
              /w/{r.requested_slug} was taken since. Approve with another address.
            </p>
          ) : null}
        </div>
      </div>
      {canReview ? (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Button variant="subtle" onClick={onDecline} disabled={busy}>
            <X size={14} aria-hidden />
            Decline…
          </Button>
          <Button variant="outline" onClick={onEdit} disabled={busy}>
            <Pencil size={14} aria-hidden />
            {slugTaken ? "Approve with another address…" : "Approve with changes…"}
          </Button>
          {slugTaken ? null : (
            <Button variant="primary" loading={busy} onClick={onApprove}>
              {busy ? null : <Check size={14} aria-hidden />}
              Approve
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}

function HandledRow({ r }: { r: RequestRow }) {
  const router = useRouter();
  const reviewer =
    r.status === "approved" && !r.reviewed_by
      ? "Approved automatically"
      : r.status === "approved"
        ? `Approved by ${r.reviewer_name ?? "an admin"}`
        : r.status === "rejected"
          ? `Declined by ${r.reviewer_name ?? "an admin"}`
          : "Withdrawn by the requester";
  return (
    <li
      id={`request-${r.id}`}
      className="flex flex-wrap items-start gap-3 rounded-[8px] border border-[var(--border)] px-4 py-3"
    >
      <WorkspaceIcon name={r.requested_name} iconFileId={null} guildIcon={r.guild_icon} size={28} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[14px] font-medium [overflow-wrap:anywhere]">
            {r.requested_name}
          </span>
          <span className="font-mono text-[12px] text-[var(--text-secondary)]">
            /w/{r.workspace_slug ?? r.requested_slug}
          </span>
          <Badge tone={r.status}>{r.status === "rejected" ? "Declined" : r.status}</Badge>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-[var(--text-secondary)]">
          <Requester r={r} />
          <span aria-hidden>·</span>
          <span>
            {reviewer} <When at={r.reviewed_at ?? r.created_at} />
          </span>
        </div>
        {r.review_note ? (
          <p className="mt-1.5 text-[13px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
            “{r.review_note}”
          </p>
        ) : null}
      </div>
      {r.workspace_id ? (
        <Menu>
          <MenuTrigger asChild>
            <Button size="icon" variant="subtle" aria-label={`Actions for ${r.requested_name}`}>
              <MoreHorizontal size={16} />
            </Button>
          </MenuTrigger>
          <MenuContent align="end" className="w-[200px]">
            <MenuItem
              icon={<Building2 size={15} />}
              onSelect={() => router.push(`/admin/workspaces/${r.workspace_id}`)}
            >
              Manage workspace
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<ArrowUpRight size={15} />}
              onSelect={() => window.open(workspacePath(r.workspace_slug ?? r.requested_slug))}
            >
              Open in a new tab
            </MenuItem>
          </MenuContent>
        </Menu>
      ) : null}
    </li>
  );
}
