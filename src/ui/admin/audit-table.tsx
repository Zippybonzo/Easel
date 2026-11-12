import type { AuditRow } from "@/server/admin/audit";
import { EmptyState } from "@/ui/empty-state";
import { ScrollText } from "@/ui/icons";
import Link from "next/link";
import { EMPTY, When } from "./common";
import { Table, Td, Th, Tr, linkClass } from "./table";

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
          <Th>Target</Th>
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
            <Td className="max-w-[180px] truncate">{row.actor_name ?? row.actor_kind}</Td>
            <Td className="whitespace-nowrap font-mono text-[13px]">{row.action}</Td>
            <Td className="max-w-[200px] truncate text-[var(--text-secondary)]">
              {row.target_type}
              {row.target_id ? (
                <span className="font-mono text-[13px]" title={row.target_id}>
                  {" "}
                  {row.target_id.slice(0, 8)}
                </span>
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
