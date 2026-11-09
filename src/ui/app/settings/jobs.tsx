"use client";

import { apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { CheckCircle2, RotateCcw } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { useState } from "react";

export function JobsSettings({ failures }: { failures: any[] }) {
  const { toast } = useToast();
  const [items, setItems] = useState(failures);

  return (
    <div>
      <p className="mb-6 text-[14px] text-[var(--text-secondary)]">
        Jobs that failed after five attempts land here. Retrying puts them back on the queue.
      </p>
      {items.length ? (
        items.map((f) => (
          <div key={f.id} className="flex items-start gap-2 border-b border-[var(--border)] py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium">{f.type}</div>
              <div className="truncate text-[12px] text-[var(--danger)]">{f.error}</div>
              <div className="truncate font-mono text-[11px] text-[var(--text-tertiary)]">
                {f.payload_json}
              </div>
            </div>
            <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
              {relativeTime(f.created_at)}
            </span>
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Retry job"
              onClick={async () => {
                await apiPost("/api/jobs/failures", { id: f.id });
                setItems((prev) => prev.filter((x) => x.id !== f.id));
                toast("Job queued again");
              }}
            >
              <RotateCcw size={14} />
            </Button>
          </div>
        ))
      ) : (
        <EmptyState
          compact
          icon={<CheckCircle2 size={18} />}
          title="No failed jobs"
          description="Everything in the queue has run. Failures will show up here."
        />
      )}
    </div>
  );
}
