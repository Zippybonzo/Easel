"use client";

import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { CheckCircle2, Loader2, RotateCcw } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useState } from "react";
import {
  SettingsEmpty,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
  rowActionClass,
} from "./primitives";

export function JobsSettings({ failures }: { failures?: any[] }) {
  const { toast } = useToast();
  const [items, setItems] = useState<any[] | null>(failures ?? null);
  const [retrying, setRetrying] = useState<string | null>(null);

  const retry = async (id: string) => {
    setRetrying(id);
    try {
      await apiPost("/api/jobs/failures", { id });
      setItems((prev) => (prev ?? []).filter((x) => x.id !== id));
      toast("Job queued again");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not retry the job", { tone: "error" });
    } finally {
      setRetrying(null);
    }
  };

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
        <SettingsSkeleton rows={2} table />
      ) : items.length ? (
        <SettingsTable>
          {items.map((f) => (
            <div key={f.id} data-tr data-align="start" className="group gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[13px] leading-5">{f.type}</div>
                <div
                  className="truncate text-[12px] leading-[18px] text-[var(--danger)]"
                  title={f.error}
                >
                  {f.error}
                </div>
                <div
                  className="truncate font-mono text-[12px] leading-[18px] text-[var(--text-secondary)]"
                  title={f.payload_json}
                >
                  {f.payload_json}
                </div>
              </div>
              <span className="shrink-0 text-[13px] leading-5 tabular-nums text-[var(--text-secondary)]">
                {relativeTime(f.created_at)}
              </span>
              <Tooltip label="Retry job">
                <button
                  type="button"
                  className={`${rowActionClass} -mt-1`}
                  aria-label={`Retry ${f.type}`}
                  disabled={retrying === f.id}
                  onClick={() => void retry(f.id)}
                >
                  {retrying === f.id ? (
                    <Loader2 size={15} className="easel-spin" aria-hidden />
                  ) : (
                    <RotateCcw size={15} aria-hidden />
                  )}
                </button>
              </Tooltip>
            </div>
          ))}
        </SettingsTable>
      ) : (
        <SettingsEmpty
          icon={<CheckCircle2 size={16} />}
          description="Everything in the queue has run."
        >
          No failed jobs
        </SettingsEmpty>
      )}
    </SettingsSection>
  );
}
