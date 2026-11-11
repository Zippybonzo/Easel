"use client";

import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { formatBytes } from "@/lib/upload";
import { Button } from "@/ui/button";
import { IconPicker } from "@/ui/emoji-picker";
import { Input, Select, Switch } from "@/ui/inputs";
import type { PageIconValue } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";
import { SettingsNote, SettingsRow, SettingsSection } from "./primitives";

type Quotas = {
  storageBytes: number;
  perFileBytes: number;
  maxPages: number;
  maxMembers: number;
  maxGuests: number;
  guestInvitesPerDay: number;
  exportsPerDay: number;
  apiTokensPerUser: number;
};

export function WorkspaceSettingsForm({
  workspace,
  canManage,
}: {
  workspace: { id: string; name: string; slug: string; settings: any; iconFileId?: string | null };
  canManage: boolean;
}) {
  const { toast } = useToast();
  const { setWorkspace } = useWorkspace();
  const [settings, setSettings] = useState(workspace.settings);
  const [iconFileId, setIconFileId] = useState<string | null>(workspace.iconFileId ?? null);
  const [quotas, setQuotas] = useState<Quotas | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!canManage) return;
    apiGet<{ quotas: Quotas }>("/api/workspace/webhook")
      .then((o) => setQuotas(o.quotas))
      .catch(() => {});
  }, [canManage]);

  const patch = async (body: Record<string, unknown>) => {
    try {
      const res = await apiPatch<{ workspace: any }>("/api/workspace", body);
      if (res?.workspace) {
        setWorkspace((prev) => ({
          ...prev,
          name: res.workspace.name ?? prev.name,
          iconFileId: res.workspace.iconFileId ?? null,
          startWeekOn: res.workspace.settingsJson?.startWeekOn ?? prev.startWeekOn,
        }));
        if (body.iconFileId !== undefined) setIconFileId(res.workspace.iconFileId ?? null);
      }
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast("Saved");
    } catch {
      toast("Could not save", { tone: "error" });
    }
  };

  const setFlag = (key: string, v: unknown) => {
    setSettings((s: any) => ({ ...s, [key]: v }));
    void patch({ settings: { [key]: v } });
  };

  const retention = (key: "fullDays" | "dailyDays" | "weeklyDays", raw: string) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n === settings.versionRetention?.[key]) return;
    const next = { ...settings.versionRetention, [key]: n };
    setSettings((s: any) => ({ ...s, versionRetention: next }));
    void patch({ settings: { versionRetention: next } });
  };

  const iconValue: PageIconValue = iconFileId ? { type: "file", fileId: iconFileId } : null;

  return (
    <>
      <SettingsSection title="Workspace">
        <SettingsRow
          label="Icon"
          description="Upload an image. It shows in the sidebar and the workspace switcher."
          control={
            <Popover>
              <PopoverTrigger asChild disabled={!canManage}>
                <button
                  type="button"
                  className="easel-hover flex h-11 w-11 items-center justify-center rounded-[10px] hover:bg-[var(--bg-hover)] disabled:pointer-events-none"
                  aria-label="Change workspace icon"
                >
                  {iconFileId ? (
                    <img
                      src={`/api/files/${iconFileId}?v=thumb`}
                      alt=""
                      className="h-9 w-9 rounded-[8px] object-cover"
                    />
                  ) : (
                    <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[var(--bg-active)] text-[17px] font-semibold text-[var(--text-secondary)]">
                      {workspace.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent>
                <IconPicker
                  allowedTabs={["Upload"]}
                  value={iconValue}
                  onChange={async (next) => {
                    const fileId = next?.type === "file" ? next.fileId : null;
                    setIconFileId(fileId);
                    await patch({ iconFileId: fileId });
                  }}
                  onRemove={async () => {
                    setIconFileId(null);
                    await patch({ iconFileId: null });
                  }}
                />
              </PopoverContent>
            </Popover>
          }
        />
        <SettingsRow
          label="Name"
          htmlFor="settings-workspace-name"
          description="You can use your organisation's name or your community's."
          control={
            <Input
              id="settings-workspace-name"
              className="w-[240px]"
              defaultValue={workspace.name}
              disabled={!canManage}
              maxLength={120}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== workspace.name) void patch({ name });
              }}
            />
          }
        />
        <SettingsRow
          label="Address"
          description="The workspace address is set when the workspace is created."
          control={
            <code className="rounded-[6px] bg-[var(--bg-hover)] px-2 py-1 font-mono text-[12px] text-[var(--text-secondary)]">
              /w/{workspace.slug}
            </code>
          }
        />
      </SettingsSection>

      <SettingsSection title="Defaults">
        <SettingsRow
          label="Week starts on"
          description="Used by calendars, date pickers and timelines for everyone."
          control={
            <Select
              value={String(settings.startWeekOn ?? 1)}
              disabled={!canManage}
              onValueChange={(v) => setFlag("startWeekOn", Number(v))}
              options={[
                { value: "1", label: "Monday" },
                { value: "0", label: "Sunday" },
              ]}
            />
          }
        />
        <SettingsRow
          label="Page analytics"
          description="Record page views and show view counts to members."
          control={
            <Switch
              checked={settings.pageAnalyticsEnabled !== false}
              disabled={!canManage}
              onCheckedChange={(v) => setFlag("pageAnalyticsEnabled", v)}
            />
          }
        />
        <SettingsRow
          label="Anonymous form responses"
          description="Let forms accept responses from people who are not signed in."
          control={
            <Switch
              checked={settings.allowAnonymousForms !== false}
              disabled={!canManage}
              onCheckedChange={(v) => setFlag("allowAnonymousForms", v)}
            />
          }
        />
        <SettingsRow
          label="Admins can open private teamspaces"
          description="Turn off to keep private teamspaces private from admins too."
          control={
            <Switch
              checked={settings.adminsSeePrivateTeamspaces !== false}
              disabled={!canManage}
              onCheckedChange={(v) => setFlag("adminsSeePrivateTeamspaces", v)}
            />
          }
        />
      </SettingsSection>

      <SettingsSection
        title="Version history"
        description="Easel keeps every version for a while, then thins older ones out."
      >
        {(
          [
            [
              "fullDays",
              "Keep every version for",
              "Days before versions are thinned to one a day.",
            ],
            [
              "dailyDays",
              "Keep daily versions for",
              "Days before versions are thinned to one a week.",
            ],
            ["weeklyDays", "Keep weekly versions for", "Days before old versions are removed."],
          ] as const
        ).map(([key, label, description]) => (
          <SettingsRow
            key={key}
            label={label}
            description={description}
            htmlFor={`settings-retention-${key}`}
            control={
              <span className="flex items-center gap-2 text-[14px] text-[var(--text-secondary)]">
                <Input
                  id={`settings-retention-${key}`}
                  type="number"
                  min={1}
                  max={3650}
                  className="w-20 text-right"
                  disabled={!canManage}
                  defaultValue={settings.versionRetention?.[key]}
                  onBlur={(e) => retention(key, e.target.value)}
                />
                days
              </span>
            }
          />
        ))}
      </SettingsSection>

      {canManage ? (
        <SettingsSection title="Export">
          <SettingsRow
            label="Export all workspace content"
            description="A zip of every page as Markdown and every database as CSV. You get a notification when it is ready."
            control={
              <Button
                size="sm"
                variant="outline"
                loading={exporting}
                onClick={async () => {
                  setExporting(true);
                  try {
                    await apiPost("/api/export/workspace.zip");
                    toast("Export started. You will get a notification when it is ready.");
                  } catch {
                    toast("Could not start the export", { tone: "error" });
                  } finally {
                    setExporting(false);
                  }
                }}
              >
                Export
              </Button>
            }
          />
        </SettingsSection>
      ) : null}

      {canManage && quotas ? (
        <SettingsSection
          title="Limits"
          description="Set by the Easel platform admins. Ask them if you need more room."
        >
          <div className="grid grid-cols-2 gap-x-8 sm:grid-cols-4">
            {(
              [
                ["Storage", formatBytes(quotas.storageBytes)],
                ["Largest file", formatBytes(quotas.perFileBytes)],
                ["Pages", quotas.maxPages.toLocaleString()],
                ["Members", quotas.maxMembers.toLocaleString()],
                ["Guests", quotas.maxGuests.toLocaleString()],
                ["Guest invites a day", quotas.guestInvitesPerDay],
                ["Exports a day", quotas.exportsPerDay],
                ["API tokens each", quotas.apiTokensPerUser],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="py-3" data-settings-row>
                <div className="text-[12px] text-[var(--text-secondary)]">{label}</div>
                <div className="text-[15px] tabular-nums">{value}</div>
              </div>
            ))}
          </div>
        </SettingsSection>
      ) : null}

      {!canManage ? (
        <SettingsNote>Only workspace admins can change these settings.</SettingsNote>
      ) : null}
    </>
  );
}
