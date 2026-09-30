"use client";

import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

type AuditEntry = {
  id?: string;
  createdAt: string;
  action: string;
  actorName?: string | null;
  reason?: string | null;
  targetType?: string | null;
};

const ACTION_LABELS: Record<string, string> = {
  "inspect.start": "Started a read-only inspection of a member's view",
  "inspect.end": "Ended a read-only inspection",
  "inspect.page_view": "Viewed a page while inspecting",
  "workspace.suspend": "Paused the workspace",
  "workspace.unsuspend": "Resumed the workspace",
  "workspace.quota_change": "Changed the workspace limits",
};

const labelFor = (action: string): string =>
  ACTION_LABELS[action] ?? action.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

const entriesOf = (data: any): AuditEntry[] => {
  const list = Array.isArray(data)
    ? data
    : (data?.entries ?? data?.events ?? data?.items ?? data?.audit ?? []);
  return Array.isArray(list) ? list : [];
};

export function SecuritySettings({ canManage }: { canManage: boolean }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);

  useEffect(() => {
    if (!canManage) return;
    apiGet("/api/workspace/audit")
      .then((data) => setEntries(entriesOf(data)))
      .catch(() => setEntries([]));
  }, [canManage]);

  if (!canManage)
    return (
      <div>
        <h1 className="mb-2 text-[24px] font-bold">Security</h1>
        <p className="text-[14px] text-[var(--text-secondary)]">
          Only admins can see security activity.
        </p>
      </div>
    );

  return (
    <div>
      <h1 className="mb-1 text-[24px] font-bold">Security</h1>
      <p className="mb-5 text-[14px] text-[var(--text-secondary)]">
        When a platform admin looks at your workspace to help with a problem, it is recorded here.
        Inspection is read-only, time-limited and needs a reason.
      </p>

      {entries === null ? (
        <div className="flex flex-col gap-3 pt-2">
          <div className="easel-skeleton h-[20px] w-full" />
          <div className="easel-skeleton h-[20px] w-[80%]" />
        </div>
      ) : entries.length ? (
        <div className="flex flex-col">
          {entries.map((e, i) => (
            <div
              key={e.id ?? `${e.createdAt}-${i}`}
              className="border-b border-[var(--border)] py-2.5"
            >
              <div className="text-[14px]">{labelFor(e.action)}</div>
              <div className="text-[12px] text-[var(--text-tertiary)]">
                {e.actorName ? `${e.actorName} · ` : ""}
                {relativeTime(e.createdAt)}
                {e.reason ? ` · “${e.reason}”` : ""}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-3 rounded-[8px] bg-[var(--bg-hover)] px-4 py-4">
          <ShieldCheck size={18} className="shrink-0 text-[var(--text-secondary)]" />
          <p className="text-[14px] text-[var(--text-secondary)]">
            Nobody from the platform has inspected this workspace.
          </p>
        </div>
      )}
    </div>
  );
}
