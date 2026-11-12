"use client";

import { apiDelete } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { formatBytes } from "@/lib/upload";
import { iconButtonClass } from "@/ui/button";
import { CheckCircle2, Trash2 } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { SettingsEmpty, SettingsSection, SettingsTable } from "./primitives";

export function StorageSettings({ stats }: { stats: any }) {
  const { toast } = useToast();
  const [orphaned, setOrphaned] = useState<any[]>(stats.orphaned ?? []);

  return (
    <>
      <SettingsSection title="Usage">
        <div className="flex items-baseline gap-2 py-3" data-settings-row>
          <span className="text-[24px] font-semibold tabular-nums">
            {formatBytes(stats.totalBytes)}
          </span>
          <span className="text-[14px] text-[var(--text-secondary)]">
            across {Number(stats.fileCount).toLocaleString()} files
          </span>
        </div>
      </SettingsSection>

      <SettingsSection title="Largest files">
        {stats.largest?.length ? (
          <SettingsTable>
            {stats.largest.map((f: any) => (
              <div key={f.id} data-tr className="min-h-[40px] gap-3">
                <span className="min-w-0 flex-1 truncate text-[14px]">{f.name}</span>
                <span className="hidden shrink-0 text-[12px] text-[var(--text-secondary)] sm:block">
                  {f.mime}
                </span>
                <span className="w-20 shrink-0 text-right text-[13px] tabular-nums">
                  {formatBytes(f.size)}
                </span>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty>No files uploaded yet.</SettingsEmpty>
        )}
      </SettingsSection>

      <SettingsSection
        title="Unreferenced files"
        description="Files nothing links to any more. They are removed automatically after seven days."
      >
        {orphaned.length ? (
          <SettingsTable>
            {orphaned.map((f: any) => (
              <div key={f.id} data-tr className="min-h-[40px] gap-3">
                <span className="min-w-0 flex-1 truncate text-[14px]">{f.name}</span>
                <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
                  {relativeTime(f.created_at)}
                </span>
                <span className="w-20 shrink-0 text-right text-[13px] tabular-nums">
                  {formatBytes(f.size)}
                </span>
                <button
                  type="button"
                  className={iconButtonClass}
                  aria-label={`Delete ${f.name}`}
                  onClick={async () => {
                    try {
                      await apiDelete(`/api/files/${f.id}`);
                      setOrphaned((prev) => prev.filter((x) => x.id !== f.id));
                      toast("File deleted");
                    } catch {
                      toast("Could not delete the file", { tone: "error" });
                    }
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <div className="flex items-center gap-2.5 py-4 text-[14px] text-[var(--text-secondary)]">
            <CheckCircle2 size={16} className="shrink-0" />
            Nothing to clean up. Every file is still linked from a page.
          </div>
        )}
      </SettingsSection>
    </>
  );
}
