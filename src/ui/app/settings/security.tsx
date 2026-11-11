"use client";

import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { ShieldCheck } from "@/ui/icons";
import { Select, Switch } from "@/ui/inputs";
import { useEffect, useState } from "react";
import {
  SettingsNote,
  SettingsRow,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
} from "./primitives";
import { usePolicy } from "./use-policy";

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
  const { policy, update } = usePolicy();

  useEffect(() => {
    if (!canManage) return;
    apiGet("/api/workspace/audit")
      .then((data) => setEntries(entriesOf(data)))
      .catch(() => setEntries([]));
  }, [canManage]);

  if (!canManage)
    return <SettingsNote>Only workspace admins can see security settings.</SettingsNote>;

  return (
    <>
      <SettingsSection title="General">
        {policy ? (
          <>
            <SettingsRow
              label="Disable publishing to the web"
              description="Nobody can publish pages or share public links. Pages that are already published go offline until this is turned off."
              control={
                <Switch
                  checked={policy.publishing === "off"}
                  onCheckedChange={(v) => void update({ publishing: v ? "off" : "members" })}
                />
              }
            />
            <SettingsRow
              label="Guest invites"
              description="Who can invite people from outside the workspace to individual pages. Invites already sent keep working until they expire."
              control={
                <Select
                  value={policy.guestInvites}
                  onValueChange={(v) =>
                    void update({ guestInvites: v as typeof policy.guestInvites })
                  }
                  options={[
                    { value: "members", label: "Members with full access" },
                    { value: "admins", label: "Only admins" },
                    { value: "off", label: "Nobody" },
                  ]}
                />
              }
            />
            <SettingsRow
              label="Export"
              description="Who can download pages as Markdown, HTML or zip files, and databases as CSV."
              control={
                <Select
                  value={policy.exports}
                  onValueChange={(v) => void update({ exports: v as typeof policy.exports })}
                  options={[
                    { value: "members", label: "Anyone who can view" },
                    { value: "admins", label: "Only admins" },
                  ]}
                />
              }
            />
          </>
        ) : (
          <SettingsSkeleton />
        )}
      </SettingsSection>

      <SettingsSection
        title="Platform access"
        description="When an Easel platform admin looks at your workspace to help with a problem, it is recorded here. Inspection is read-only, time-limited and needs a reason."
      >
        {entries === null ? (
          <SettingsSkeleton />
        ) : entries.length ? (
          <SettingsTable>
            {entries.map((e, i) => (
              <div key={e.id ?? `${e.createdAt}-${i}`} data-tr className="gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[14px]">{labelFor(e.action)}</div>
                  <div className="truncate text-[12px] text-[var(--text-secondary)]">
                    {e.actorName ? `${e.actorName}, ` : ""}
                    {relativeTime(e.createdAt)}
                    {e.reason ? `: "${e.reason}"` : ""}
                  </div>
                </div>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <div className="flex items-center gap-2.5 py-4 text-[14px] text-[var(--text-secondary)]">
            <ShieldCheck size={16} className="shrink-0" />
            Nobody from the platform has inspected this workspace.
          </div>
        )}
      </SettingsSection>
    </>
  );
}
