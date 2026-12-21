"use client";

import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { ShieldCheck } from "@/ui/icons";
import { Select, Switch } from "@/ui/inputs";
import { PanelError } from "@/ui/panel-error";
import { useEffect, useState } from "react";
import {
  SettingsEmpty,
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
  "inspect.start": "Started a read-only inspection of a member’s view",
  "inspect.end": "Ended a read-only inspection",
  "inspect.page_view": "Viewed a page while inspecting",
  "workspace.suspend": "Paused the workspace",
  "workspace.unsuspend": "Resumed the workspace",
  "workspace.quota_change": "Changed the workspace limits",
  "workspace.quotas": "Changed the workspace limits",
  "workspace.rename": "Renamed the workspace",
  "workspace.restore": "Restored the workspace",
  "workspace.ai.enable": "Turned AI on for the workspace",
  "workspace.ai.disable": "Turned AI off for the workspace",
  "workspace.ai.update": "Changed what AI the workspace may use",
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
  const [loadError, setLoadError] = useState(false);
  const [locked, setLocked] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!canManage) return;
    setLoadError(false);
    // Not apiGet: a 402 here is part of the screen, not a reason to open the upgrade dialog.
    fetch("/api/workspace/audit")
      .then(async (res) => {
        if (res.status === 402) return setLocked(true);
        if (!res.ok) throw new Error(res.statusText);
        setEntries(entriesOf(await res.json()));
      })
      .catch(() => setLoadError(true));
  }, [canManage, attempt]);

  if (!canManage)
    return <SettingsNote>Only workspace admins can see security settings.</SettingsNote>;

  return (
    <>
      <SettingsSection title="Sharing and export">
        {policy ? (
          <>
            <SettingsRow
              label="Disable publishing to the web"
              description="Nobody can publish pages or share public links. Published pages go offline until this is off."
              htmlFor="settings-disable-publishing"
              control={
                <Switch
                  id="settings-disable-publishing"
                  checked={policy.publishing === "off"}
                  onCheckedChange={(v) => void update({ publishing: v ? "off" : "members" })}
                />
              }
            />
            <SettingsRow
              label="Guest invites"
              description="Who can invite outsiders to individual pages. Invites already sent work until they expire."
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
        description="Recorded here whenever a platform admin looks at your workspace to help with a problem. Inspection is read-only, time-limited and needs a reason."
      >
        {locked ? (
          <SettingsNote>
            Platform access history is part of the Business plan. See{" "}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-[var(--text-primary)]"
              onClick={() =>
                window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "plan" }))
              }
            >
              Plan
            </button>
            .
          </SettingsNote>
        ) : entries === null && loadError ? (
          <PanelError
            title="Couldn’t load platform access"
            onRetry={() => setAttempt((n) => n + 1)}
          />
        ) : entries === null ? (
          <SettingsSkeleton rows={2} table />
        ) : entries.length ? (
          <SettingsTable>
            <div data-head className="gap-3">
              <span className="min-w-0 flex-1">Action</span>
              <span className="hidden w-[140px] sm:block">By</span>
              <span className="w-[120px] text-right">When</span>
            </div>
            {entries.map((e, i) => (
              <div key={e.id ?? `${e.createdAt}-${i}`} data-tr className="gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px]">{labelFor(e.action)}</div>
                  <div
                    className="truncate text-[12px] text-[var(--text-secondary)]"
                    title={e.reason ?? undefined}
                  >
                    <span className="sm:hidden">
                      {e.actorName ?? "Platform admin"}
                      {e.reason ? " · " : ""}
                    </span>
                    {e.reason ? `“${e.reason}”` : null}
                  </div>
                </div>
                <span className="hidden w-[140px] truncate text-[13px] text-[var(--text-secondary)] sm:block">
                  {e.actorName ?? "Platform admin"}
                </span>
                <time
                  dateTime={e.createdAt}
                  title={new Date(e.createdAt).toLocaleString()}
                  suppressHydrationWarning
                  className="w-[120px] truncate text-right text-[13px] tabular-nums text-[var(--text-secondary)]"
                >
                  {relativeTime(e.createdAt)}
                </time>
              </div>
            ))}
          </SettingsTable>
        ) : (
          <SettingsEmpty
            icon={<ShieldCheck size={16} />}
            description="If a platform admin ever looks at this workspace, it is listed here with their reason."
          >
            Nobody from the platform has inspected this workspace
          </SettingsEmpty>
        )}
      </SettingsSection>
    </>
  );
}
