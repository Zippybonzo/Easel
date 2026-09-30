import type { AuditRow } from "@/server/admin/audit";
import { EmptyState } from "@/ui/empty-state";
import { ScrollText } from "lucide-react";
import Link from "next/link";
import { When } from "./common";
import { Table, Td, Th, Tr, linkClass } from "./table";

export function AuditTable({ rows }: { rows: AuditRow[] }) {
  if (!rows.length)
    return <EmptyState compact icon={<ScrollText size={18} />} title="No audit entries yet" />;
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
            <Td className="whitespace-nowrap">{row.actor_name ?? row.actor_kind}</Td>
            <Td className="whitespace-nowrap font-mono text-[13px]">{row.action}</Td>
            <Td className="max-w-[200px] truncate text-[var(--text-secondary)]">
              {row.target_type}
              {row.target_id ? ` ${row.target_id.slice(0, 8)}` : ""}
            </Td>
            <Td className="whitespace-nowrap">
              {row.workspace_id ? (
                <Link href={`/admin/workspaces/${row.workspace_id}`} className={linkClass}>
                  {row.workspace_name ?? row.workspace_id.slice(0, 8)}
                </Link>
              ) : (
                <span className="text-[var(--text-tertiary)]">-</span>
              )}
            </Td>
            <Td className="max-w-[280px] truncate text-[var(--text-secondary)]">
              {row.reason ?? ""}
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}
