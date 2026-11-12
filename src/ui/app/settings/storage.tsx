"use client";

import { ApiError, apiDelete } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { formatBytes } from "@/lib/upload";
import { useConfirm } from "@/ui/confirm";
import { CheckCircle2, HardDrive, Trash2 } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useState } from "react";
import { SettingsEmpty, SettingsSection, SettingsTable, rowDangerActionClass } from "./primitives";

export function StorageSettings({ stats }: { stats: any }) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [orphaned, setOrphaned] = useState<any[]>(stats.orphaned ?? []);
  const fileCount = Number(stats.fileCount);

  const remove = async (f: any) => {
    const ok = await confirm({
      title: `Delete “${f.name}”?`,
      description: "Nothing links to this file any more. Deleting it cannot be undone.",
      confirmLabel: "Delete file",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/files/${f.id}`);
      setOrphaned((prev) => prev.filter((x) => x.id !== f.id));
      toast("File deleted");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not delete the file", { tone: "error" });
    }
  };

  return (
    <>
      <SettingsSection title="Usage">
        <div className="flex items-baseline gap-2 py-3" data-settings-row>
          <span className="text-[20px] font-semibold leading-7 tabular-nums">
            {formatBytes(stats.totalBytes)}
          </span>
          <span className="text-[14px] tabular-nums text-[var(--text-secondary)]">
            across {fileCount.toLocaleString()} {fileCount === 1 ? "file" : "files"}
          </span>
        </div>
      </SettingsSection>

      <SettingsSection title="Largest files">
        {stats.largest?.length ? (
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="min-w-0 flex-1">Name</span>
              <span className="hidden w-[160px] sm:block">Type</span>
              <span className="w-20 shrink-0 text-right">Size</span>
            </div>
            {stats.largest.map((f: any) => (
              <div key={f.id} data-tr data-compact className="gap-3">
                <span className="min-w-0 flex-1 truncate text-[14px]" title={f.name}>
                  {f.name}
                </span>
                <span className="hidden w-[160px] truncate text-[13px] text-[var(--text-secondary)] sm:block">
                  {f.mime}
                </span>
                <span className="w-20 shrink-0 text-right text-[13px] tabular-nums text-[var(--text-secondary)]">
                  {formatBytes(f.size)}
                </span>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty
            icon={<HardDrive size={16} />}
            description="Images and files added to pages are counted here."
          >
            No files uploaded yet
          </SettingsEmpty>
        )}
      </SettingsSection>

      <SettingsSection
        title="Unreferenced files"
        description="Files nothing links to any more. They are removed automatically after seven days."
      >
        {orphaned.length ? (
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="min-w-0 flex-1">Name</span>
              <span className="hidden w-[120px] sm:block">Uploaded</span>
              <span className="w-20 shrink-0 text-right">Size</span>
              <span className="w-7 shrink-0" />
            </div>
            {orphaned.map((f: any) => (
              <div key={f.id} data-tr data-compact className="group gap-3">
                <span className="min-w-0 flex-1 truncate text-[14px]" title={f.name}>
                  {f.name}
                </span>
                <span className="hidden w-[120px] truncate text-[13px] tabular-nums text-[var(--text-secondary)] sm:block">
                  {relativeTime(f.created_at)}
                </span>
                <span className="w-20 shrink-0 text-right text-[13px] tabular-nums text-[var(--text-secondary)]">
                  {formatBytes(f.size)}
                </span>
                <Tooltip label="Delete file">
                  <button
                    type="button"
                    className={rowDangerActionClass}
                    aria-label={`Delete ${f.name}`}
                    onClick={() => void remove(f)}
                  >
                    <Trash2 size={15} aria-hidden />
                  </button>
                </Tooltip>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty
            icon={<CheckCircle2 size={16} />}
            description="Every file is still linked from a page."
          >
            Nothing to clean up
          </SettingsEmpty>
        )}
      </SettingsSection>
    </>
  );
}
