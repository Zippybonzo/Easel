"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { When } from "./common";
import { useAdminAction } from "./confirm";
import { Table, Td, Th, Tr, linkClass } from "./table";

export type FailureRow = {
  id: string;
  type: string;
  error: string | null;
  attempts: number;
  createdAt: string;
  workspaceId: string | null;
  workspaceName: string | null;
};

export function JobsTable({ failures }: { failures: FailureRow[] }) {
  const act = useAdminAction();
  if (!failures.length)
    return <EmptyState compact icon={<CheckCircle2 size={18} />} title="No failed jobs" />;
  return (
    <Table>
      <thead>
        <tr>
          <Th>Job</Th>
          <Th>Workspace</Th>
          <Th>Error</Th>
          <Th className="text-right">Attempts</Th>
          <Th>Failed</Th>
          <Th />
        </tr>
      </thead>
      <tbody>
        {failures.map((f) => (
          <Tr key={f.id}>
            <Td className="whitespace-nowrap font-mono text-[13px]">{f.type}</Td>
            <Td className="whitespace-nowrap">
              {f.workspaceId ? (
                <Link href={`/admin/workspaces/${f.workspaceId}`} className={linkClass}>
                  {f.workspaceName ?? f.workspaceId.slice(0, 8)}
                </Link>
              ) : (
                <span className="text-[var(--text-tertiary)]">-</span>
              )}
            </Td>
            <Td className="max-w-[320px] truncate text-[var(--text-secondary)]">
              <span title={f.error ?? undefined}>{f.error}</span>
            </Td>
            <Td className="text-right tabular-nums">{f.attempts}</Td>
            <Td className="whitespace-nowrap text-[var(--text-secondary)]">
              <When at={f.createdAt} />
            </Td>
            <Td className="text-right">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  act(
                    () => api("/api/admin/jobs", { method: "POST", json: { id: f.id } }),
                    "Job queued again",
                  ).catch(() => undefined)
                }
              >
                Retry
              </Button>
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}
