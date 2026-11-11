"use client";

import { apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { iconButtonClass } from "@/ui/button";
import { CheckCircle2, RotateCcw } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { SettingsSection, SettingsSkeleton, SettingsTable } from "./primitives";

export function JobsSettings({ failures }: { failures?: any[] }) {
  const { toast } = useToast();
  const [items, setItems] = useState<any[] | null>(failures ?? null);

  useEffect(() => {
    if (failures) return;
    apiGet<{ failures: any[] }>("/api/jobs/failures")
      .then((r) => setItems(r.failures))
      .catch(() => setItems([]));
  }, [failures]);

  return (
    <SettingsSection
      title="Failed jobs"
      description="Jobs that still failed after five attempts. Retrying puts them back on the queue."
    >
      {items === null ? (
        <SettingsSkeleton />
      ) : items.length ? (
        <SettingsTable>
          {items.map((f) => (
            <div key={f.id} data-tr className="items-start gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[14px]">{f.type}</div>
                <div className="truncate text-[12px] text-[var(--color-text-red)]">{f.error}</div>
                <div className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                  {f.payload_json}
                </div>
              </div>
              <span className="shrink-0 pt-0.5 text-[12px] text-[var(--text-secondary)]">
                {relativeTime(f.created_at)}
              </span>
              <button
                type="button"
                className={iconButtonClass}
                aria-label="Retry job"
                onClick={async () => {
                  try {
                    await apiPost("/api/jobs/failures", { id: f.id });
                    setItems((prev) => (prev ?? []).filter((x) => x.id !== f.id));
                    toast("Job queued again");
                  } catch {
                    toast("Could not retry the job", { tone: "error" });
                  }
                }}
              >
                <RotateCcw size={15} />
              </button>
            </div>
          ))}
        </SettingsTable>
      ) : (
        <div className="flex items-center gap-2.5 py-4 text-[14px] text-[var(--text-secondary)]">
          <CheckCircle2 size={16} className="shrink-0" />
          No failed jobs. Everything in the queue has run.
        </div>
      )}
    </SettingsSection>
  );
}
