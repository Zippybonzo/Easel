import type { AuditRow } from "@/server/admin/audit";
import { EmptyState } from "@/ui/empty-state";
import { ScrollText } from "@/ui/icons";
import Link from "next/link";
import { EMPTY, When } from "./common";
import { Table, Td, Th, Tr, linkClass } from "./table";

const ACTIONS: Record<string, string> = {
  "request.approve": "Approved a workspace request",
  "request.reject": "Declined a workspace request",
  "workspace.suspend": "Suspended a workspace",
  "workspace.restore": "Restored a workspace",
  "workspace.delete": "Deleted a workspace",
  "workspace.undelete": "Restored a deleted workspace",
  "workspace.rename": "Renamed a workspace",
  "workspace.quotas": "Changed workspace limits",
  "workspace.purge": "Purged a workspace",
  "user.ban": "Banned someone",
  "user.unban": "Unbanned someone",
  "user.revoke_sessions": "Signed someone out everywhere",
  "user.remove_password": "Removed a password",
  "admin.grant": "Granted platform access",
  "admin.revoke": "Revoked platform access",
  "inspect.start": "Started inspecting",
  "inspect.end": "Stopped inspecting",
  "job.retry": "Retried a job",
  "platform.auto_approve": "Changed automatic approval",
  "platform.ai": "Changed AI settings for this Easel",
  "workspace.ai.enable": "Turned AI on for a workspace",
  "workspace.ai.disable": "Turned AI off for a workspace",
  "workspace.ai.update": "Changed a workspace’s AI",
};

const TARGET_LABELS: Record<string, string> = {
  user: "Person",
  workspace: "Workspace",
  workspace_request: "Request",
  mail_address: "Mail address",
  platform: "Platform",
};

/** The console's page for what an entry is about, where it has one. */
const targetHref = (type: string, id: string): string | null =>
  type === "user" ? `/admin/users/${id}` : type === "workspace" ? `/admin/workspaces/${id}` : null;

/** A sentence for an audit action, falling back to its code. */
export const auditActionLabel = (action: string): string => ACTIONS[action] ?? action;

export function AuditTable({
  rows,
  emptyTitle,
  emptyDescription,
}: { rows: AuditRow[]; emptyTitle?: string; emptyDescription?: string }) {
  if (!rows.length)
    return (
      <EmptyState
        compact
        icon={<ScrollText size={16} />}
        title={emptyTitle ?? "No audit entries yet"}
        description={emptyDescription ?? "Administrative actions are recorded here as they happen."}
      />
    );
  return (
    <Table>
      <thead>
        <tr>
          <Th>When</Th>
          <Th>Actor</Th>
          <Th>Action</Th>
          <Th className="hidden md:table-cell">Target</Th>
          <Th>Workspace</Th>
          <Th>Reason</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Tr key={row.id}>
            <Td className="whitespace-nowrap text-[var(--text-secondary)]">
              <When at={row.created_at} />
            </Td>
            <Td className="max-w-[180px] truncate">
              {row.actor_user_id && row.actor_name ? (
                <Link href={`/admin/users/${row.actor_user_id}`} className={linkClass}>
                  {row.actor_name}
                </Link>
              ) : (
                (row.actor_name ?? (row.actor_kind === "system" ? "Easel" : row.actor_kind))
              )}
            </Td>
            <Td className="whitespace-nowrap">
              <span title={row.action}>{auditActionLabel(row.action)}</span>
            </Td>
            <Td className="hidden max-w-[200px] truncate text-[var(--text-secondary)] md:table-cell">
              {TARGET_LABELS[row.target_type] ?? row.target_type}
              {row.target_id ? (
                <>
                  {" "}
                  {targetHref(row.target_type, row.target_id) ? (
                    <Link
                      href={targetHref(row.target_type, row.target_id) as string}
                      className={`${linkClass} font-mono text-[13px]`}
                      title={row.target_id}
                    >
                      {row.target_id.slice(0, 8)}
                    </Link>
                  ) : (
                    <span className="font-mono text-[13px]" title={row.target_id}>
                      {row.target_id.slice(0, 8)}
                    </span>
                  )}
                </>
              ) : null}
            </Td>
            <Td className="max-w-[200px] truncate">
              {row.workspace_id ? (
                <Link href={`/admin/workspaces/${row.workspace_id}`} className={linkClass}>
                  {row.workspace_name ?? row.workspace_id.slice(0, 8)}
                </Link>
              ) : (
                <span className="text-[var(--text-tertiary)]">{EMPTY}</span>
              )}
            </Td>
            <Td className="max-w-[280px] truncate text-[var(--text-secondary)]">
              <span title={row.reason ?? undefined}>{row.reason ?? ""}</span>
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}
