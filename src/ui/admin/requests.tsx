"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ArrowUpRight, Check, Inbox, X } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, When } from "./common";
import { ConfirmDialog, useAdminAction } from "./confirm";
import { Table, Td, Th, Tr, linkClass } from "./table";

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

const STATUSES = ["pending", "approved", "rejected", "withdrawn"];

export function RequestTabs({ status }: { status: string }) {
  return (
    <div className="mb-3 flex gap-1 border-b border-[var(--border)]">
      {STATUSES.map((s) => (
        <Link
          key={s}
          href={`/admin/requests?status=${s}`}
          className={`-mb-px h-8 border-b-2 px-2.5 text-[14px] capitalize leading-8 ${
            s === status
              ? "border-[var(--text-primary)] font-medium"
              : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          {s}
        </Link>
      ))}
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

  if (!requests.length)
    return <EmptyState compact icon={<Inbox size={18} />} title={`No ${status} requests`} />;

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
            <Th />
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
                        onSelect: () => {
                          setName(r.requested_name);
                          setSlug(r.requested_slug);
                          setApproving(r);
                        },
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
                  r.guild_name
                ) : (
                  <span className="text-[var(--text-tertiary)]">No Discord server</span>
                )}
              </Td>
              <Td className="whitespace-nowrap">
                {r.global_name ?? r.username ?? "Unknown"}
                {r.requester_relation ? (
                  <span className="ml-1 text-[12px] text-[var(--text-tertiary)]">
                    {r.requester_relation}
                  </span>
                ) : null}
              </Td>
              <Td className="max-w-[260px]">
                {r.requested_name}
                {r.message ? (
                  <span
                    className="block truncate text-[12px] text-[var(--text-tertiary)]"
                    title={r.message}
                  >
                    {r.message}
                  </span>
                ) : null}
              </Td>
              <Td className="font-mono text-[13px]">{r.requested_slug}</Td>
              <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                <When at={r.created_at} />
              </Td>
              <Td>
                <Badge>{r.status}</Badge>
              </Td>
              <Td className="whitespace-nowrap text-right">
                {r.status === "pending" ? (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setName(r.requested_name);
                        setSlug(r.requested_slug);
                        setApproving(r);
                      }}
                    >
                      Approve
                    </Button>{" "}
                    <Button size="sm" variant="outline" onClick={() => setRejecting(r)}>
                      Reject
                    </Button>
                  </>
                ) : r.workspace_id ? (
                  <Link href={`/admin/workspaces/${r.workspace_id}`} className={linkClass}>
                    Open workspace
                  </Link>
                ) : (
                  <span className="text-[12px] text-[var(--text-tertiary)]">
                    {r.review_note ?? ""}
                  </span>
                )}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>

      <ConfirmDialog
        open={!!approving}
        onOpenChange={(open) => !open && setApproving(null)}
        title="Approve workspace request"
        description={
          approving
            ? approving.discord_guild_id
              ? `Creates a workspace for ${approving.guild_name}. The bot must be in the server.`
              : "Creates a workspace that isn't linked to Discord, with the requester as owner. People join it with invite links."
            : undefined
        }
        confirmLabel="Approve"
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
        <div className="mb-3 space-y-2">
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium">Name</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium">Address</span>
            <Input
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              className="font-mono"
            />
          </label>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!rejecting}
        onOpenChange={(open) => !open && setRejecting(null)}
        title="Reject workspace request"
        description="The requester can see this note."
        confirmLabel="Reject"
        destructive
        reasonLabel="Note"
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
