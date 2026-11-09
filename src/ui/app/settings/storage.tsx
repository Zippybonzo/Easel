"use client";

import { apiDelete } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { formatBytes } from "@/lib/upload";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { CheckCircle2, Trash2 } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { useState } from "react";

export function StorageSettings({ stats }: { stats: any }) {
  const { toast } = useToast();
  const [orphaned, setOrphaned] = useState(stats.orphaned ?? []);

  return (
    <div>
      <p className="mb-6 text-[15px]">
        <span className="text-[24px] font-semibold">{formatBytes(stats.totalBytes)}</span>{" "}
        <span className="text-[var(--text-secondary)]">across {stats.fileCount} files</span>
      </p>

      <section className="mb-8">
        <h2 className="mb-2 text-[15px] font-semibold">Largest files</h2>
        <div className="flex flex-col">
          {stats.largest.map((f: any) => (
            <div
              key={f.id}
              className="flex items-center gap-2 border-b border-[var(--border)] py-2 text-[14px]"
            >
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">{f.mime}</span>
              <span className="w-20 shrink-0 text-right tabular-nums">{formatBytes(f.size)}</span>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-1 text-[15px] font-semibold">Unreferenced files</h2>
        <p className="mb-2 text-[13px] text-[var(--text-secondary)]">
          Files nothing links to. They are removed automatically after a seven-day grace period.
        </p>
        <div className="flex flex-col">
          {orphaned.length ? (
            orphaned.map((f: any) => (
              <div
                key={f.id}
                className="flex items-center gap-2 border-b border-[var(--border)] py-2 text-[14px]"
              >
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                  {relativeTime(f.created_at)}
                </span>
                <span className="w-20 shrink-0 text-right tabular-nums">{formatBytes(f.size)}</span>
                <Button
                  size="iconSm"
                  variant="subtle"
                  aria-label="Delete file"
                  onClick={async () => {
                    await apiDelete(`/api/files/${f.id}`);
                    setOrphaned((prev: any[]) => prev.filter((x) => x.id !== f.id));
                    toast("File deleted");
                  }}
                >
                  <Trash2 size={14} className="text-[var(--danger)]" />
                </Button>
              </div>
            ))
          ) : (
            <EmptyState
              compact
              icon={<CheckCircle2 size={18} />}
              title="Nothing to clean up"
              description="Every uploaded file is still linked from a page."
            />
          )}
        </div>
      </section>
    </div>
  );
}
