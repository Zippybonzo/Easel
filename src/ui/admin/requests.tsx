"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ArrowUpRight, Check, Inbox, X } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Badge, FilterTabs, When } from "./common";
import { ConfirmDialog, adminLabelClass, useAdminAction } from "./confirm";
import { Table, Td, Th, Tr, smallLinkClass } from "./table";

export type RequestRow = {
  id: string;
  guild_name: string | null;
  discord_guild_id: string | null;
  requested_name: string;
  requested_slug: string;
  requester_relation: string | null;
  message: string | null;
  status: string;
  review_note: string | null;
  workspace_id: string | null;
  created_at: string;
  username: string | null;
  global_name: string | null;
};

const STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "withdrawn", label: "Withdrawn" },
];

const EMPTY_COPY: Record<string, string> = {
  pending: "New workspace requests wait here until someone approves or rejects them.",
  approved: "Requests you approve are listed here with a link to their workspace.",
  rejected: "Requests you reject are listed here with the note you left.",
  withdrawn: "Requests the requester took back are listed here.",
};

export function RequestTabs({ status }: { status: string }) {
  return (
    <div className="mb-4">
      <FilterTabs
        label="Request status"
        tabs={STATUSES.map((s) => ({
          label: s.label,
          href: `/admin/requests?status=${s.value}`,
          active: s.value === status,
        }))}
      />
    </div>
  );
}

export function RequestsTable({ requests, status }: { requests: RequestRow[]; status: string }) {
  const [approving, setApproving] = useState<RequestRow | null>(null);
  const [rejecting, setRejecting] = useState<RequestRow | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const act = useAdminAction();
  const router = useRouter();
  const id = useId();

  const approve = (r: RequestRow) => {
    setName(r.requested_name);
    setSlug(r.requested_slug);
    setApproving(r);
  };

  if (!requests.length)
    return (
      <EmptyState
        compact
        icon={<Inbox size={16} />}
        title={`No ${status} requests`}
        description={EMPTY_COPY[status]}
      />
    );

  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>Server</Th>
            <Th>Requested by</Th>
            <Th>Name</Th>
            <Th>Address</Th>
            <Th>Submitted</Th>
            <Th>Status</Th>
            <Th>
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {requests.map((r) => (
            <Tr
              key={r.id}
              menu={
                r.status === "pending"
                  ? [
                      {
                        type: "item",
                        label: "Approve",
                        icon: <Check size={15} />,
                        onSelect: () => approve(r),
                      },
                      { type: "separator" },
                      {
                        type: "item",
                        label: "Reject",
                        icon: <X size={15} />,
                        danger: true,
                        onSelect: () => setRejecting(r),
                      },
                    ]
                  : r.workspace_id
                    ? [
                        {
                          type: "item",
                          label: "Open workspace",
                          icon: <ArrowUpRight size={15} />,
                          onSelect: () => router.push(`/admin/workspaces/${r.workspace_id}`),
                        },
                      ]
                    : []
              }
            >
              <Td className="max-w-[200px] truncate">
                {r.discord_guild_id ? (
                  <span title={r.guild_name ?? undefined}>{r.guild_name}</span>
                ) : (
                  <span className="text-[var(--text-tertiary)]">No Discord server</span>
                )}
              </Td>
              <Td className="whitespace-nowrap">
                {r.global_name ?? r.username ?? "Unknown user"}
                {r.requester_relation ? (
                  <span className="ml-1 text-[12px] text-[var(--text-tertiary)]">
                    {r.requester_relation}
                  </span>
                ) : null}
              </Td>
              <Td className="max-w-[260px]">
                <span className="block truncate" title={r.requested_name}>
                  {r.requested_name}
                </span>
                {r.message ? (
                  <span
                    className="block truncate text-[12px] text-[var(--text-tertiary)]"
                    title={r.message}
                  >
                    {r.message}
                  </span>
                ) : null}
              </Td>
              <Td className="whitespace-nowrap font-mono text-[13px]">{r.requested_slug}</Td>
              <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                <When at={r.created_at} />
              </Td>
              <Td>
                <Badge>{r.status}</Badge>
              </Td>
              <Td className="whitespace-nowrap text-right">
                {r.status === "pending" ? (
                  <div className="flex items-center justify-end gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => setRejecting(r)}>
                      Reject
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => approve(r)}>
                      Approve
                    </Button>
                  </div>
                ) : r.workspace_id ? (
                  <Link href={`/admin/workspaces/${r.workspace_id}`} className={smallLinkClass}>
                    Open workspace
                    <ArrowUpRight size={14} aria-hidden />
                  </Link>
                ) : r.review_note ? (
                  <span
                    className="ml-auto block max-w-[220px] truncate text-[12px] text-[var(--text-secondary)]"
                    title={r.review_note}
                  >
                    {r.review_note}
                  </span>
                ) : null}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>

      <ConfirmDialog
        open={!!approving}
        onOpenChange={(open) => !open && setApproving(null)}
        title="Approve this request?"
        description={
          approving
            ? approving.discord_guild_id
              ? `Creates a workspace for ${approving.guild_name}. The bot must be in the server.`
              : "Creates a workspace that isn’t linked to Discord, with the requester as owner. People join it with invite links."
            : undefined
        }
        confirmLabel="Create workspace"
        confirmDisabled={!name.trim() || !slug.trim()}
        onConfirm={async () => {
          if (!approving) return;
          await act(
            () =>
              api(`/api/admin/requests/${approving.id}/approve`, {
                method: "POST",
                json: {
                  name: name !== approving.requested_name ? name : undefined,
                  slug: slug !== approving.requested_slug ? slug : undefined,
                },
              }),
            "Workspace created",
          );
        }}
      >
        <div className="space-y-3">
          <div>
            <label htmlFor={`${id}-name`} className={adminLabelClass}>
              Name
            </label>
            <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label htmlFor={`${id}-slug`} className={adminLabelClass}>
              Address
            </label>
            <Input
              id={`${id}-slug`}
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              spellCheck={false}
              autoCapitalize="off"
              className="font-mono"
            />
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!rejecting}
        onOpenChange={(open) => !open && setRejecting(null)}
        title="Reject this request?"
        description="The requester can see the note you leave."
        confirmLabel="Reject request"
        destructive
        reasonLabel="Note to the requester"
        reasonPlaceholder="Why it can’t be approved"
        onConfirm={async (note) => {
          if (!rejecting) return;
          await act(
            () =>
              api(`/api/admin/requests/${rejecting.id}/reject`, { method: "POST", json: { note } }),
            "Request rejected",
          );
        }}
      />
    </>
  );
}
