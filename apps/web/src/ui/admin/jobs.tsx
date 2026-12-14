"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { CheckCircle2, RotateCcw } from "@/ui/icons";
import Link from "next/link";
import { useState } from "react";
import { useAdminCan } from "./access";
import { EMPTY, When } from "./common";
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
  const canRetry = useAdminCan("jobs.write");
  const [retrying, setRetrying] = useState<string | null>(null);

  const retry = async (id: string) => {
    setRetrying(id);
    try {
      await act(() => api("/api/admin/jobs", { method: "POST", json: { id } }), "Job queued again");
    } catch {
      // useAdminAction has already shown the error.
    } finally {
      setRetrying(null);
    }
  };

  if (!failures.length)
    return (
      <EmptyState
        compact
        icon={<CheckCircle2 size={16} />}
        title="No failed jobs"
        description="Jobs that still fail after every retry show up here."
      />
    );
  return (
    <Table>
      <thead>
        <tr>
          <Th>Job</Th>
          <Th>Workspace</Th>
          <Th>Error</Th>
          <Th className="text-right">Attempts</Th>
          <Th>Failed</Th>
          <Th>
            <span className="sr-only">Actions</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        {failures.map((f) => (
          <Tr key={f.id}>
            <Td className="whitespace-nowrap font-mono text-[13px]">{f.type}</Td>
            <Td className="max-w-[200px] truncate">
              {f.workspaceId ? (
                <Link href={`/admin/workspaces/${f.workspaceId}`} className={linkClass}>
                  {f.workspaceName ?? f.workspaceId.slice(0, 8)}
                </Link>
              ) : (
                <span className="text-[var(--text-tertiary)]">{EMPTY}</span>
              )}
            </Td>
            <Td className="max-w-[320px] truncate text-[var(--text-secondary)]">
              <span title={f.error ?? undefined}>{f.error ?? EMPTY}</span>
            </Td>
            <Td className="text-right">{f.attempts}</Td>
            <Td className="whitespace-nowrap text-[var(--text-secondary)]">
              <When at={f.createdAt} />
            </Td>
            <Td className="text-right">
              <Button
                size="sm"
                variant="outline"
                loading={retrying === f.id}
                disabled={!canRetry}
                onClick={() => void retry(f.id)}
              >
                {retrying === f.id ? null : <RotateCcw size={14} aria-hidden />}
                Retry
              </Button>
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}
