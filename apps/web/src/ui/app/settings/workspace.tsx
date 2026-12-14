"use client";

import { ApiError, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { formatBytes } from "@/lib/upload";
import { Button } from "@/ui/button";
import { IconPicker } from "@/ui/emoji-picker";
import { Input, Select, Switch } from "@/ui/inputs";
import type { PageIconValue } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../providers";
import { SettingsCode, SettingsNote, SettingsRow, SettingsSection } from "./primitives";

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
  const chatOn = settings.chatEnabled !== false;
  const [iconFileId, setIconFileId] = useState<string | null>(workspace.iconFileId ?? null);
  const [quotas, setQuotas] = useState<Quotas | null>(null);
  const [exporting, setExporting] = useState(false);
  const savedName = useRef(workspace.name);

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
          spellcheck: res.workspace.settingsJson?.spellcheckEnabled !== false,
          chat: res.workspace.settingsJson?.chatEnabled !== false,
        }));
        if (body.iconFileId !== undefined) setIconFileId(res.workspace.iconFileId ?? null);
      }
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast("Saved");
      return true;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not save", { tone: "error" });
      return false;
    }
  };

  const setFlag = async (key: string, v: unknown) => {
    const before = settings[key];
    setSettings((s: any) => ({ ...s, [key]: v }));
    if (!(await patch({ settings: { [key]: v } })))
      setSettings((s: any) => ({ ...s, [key]: before }));
  };

  const setIcon = async (fileId: string | null) => {
    const before = iconFileId;
    setIconFileId(fileId);
    if (!(await patch({ iconFileId: fileId }))) setIconFileId(before);
  };

  const retention = async (
    key: "fullDays" | "dailyDays" | "weeklyDays",
    input: HTMLInputElement,
  ) => {
    const before = settings.versionRetention;
    const n = Number(input.value);
    if (!Number.isInteger(n) || n < 1 || n > 3650) {
      input.value = String(before?.[key] ?? "");
      return;
    }
    if (n === before?.[key]) return;
    const next = { ...before, [key]: n };
    setSettings((s: any) => ({ ...s, versionRetention: next }));
    if (!(await patch({ settings: { versionRetention: next } }))) {
      setSettings((s: any) => ({ ...s, versionRetention: before }));
      input.value = String(before?.[key] ?? "");
    }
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
                  className="easel-hover flex h-11 w-11 items-center justify-center rounded-[8px] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)] disabled:pointer-events-none data-[state=open]:bg-[var(--bg-hover)]"
                  aria-label="Change workspace icon"
                >
                  {iconFileId ? (
                    <img
                      src={`/api/files/${iconFileId}?v=thumb`}
                      alt=""
                      className="h-9 w-9 rounded-[6px] object-cover"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="flex h-9 w-9 items-center justify-center rounded-[6px] bg-[var(--bg-active)] text-[16px] font-semibold text-[var(--text-secondary)]"
                    >
                      {(workspace.name.trim().slice(0, 1) || "?").toUpperCase()}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent>
                <IconPicker
                  allowedTabs={["Upload"]}
                  value={iconValue}
                  onChange={(next) => void setIcon(next?.type === "file" ? next.fileId : null)}
                  onRemove={() => void setIcon(null)}
                />
              </PopoverContent>
            </Popover>
          }
        />
        <SettingsRow
          label="Name"
          htmlFor="settings-workspace-name"
          description="You can use your organisation’s name or your community’s."
          control={
            <Input
              id="settings-workspace-name"
              className="w-[240px] max-w-full"
              defaultValue={workspace.name}
              disabled={!canManage}
              maxLength={120}
              onBlur={(e) => {
                const input = e.currentTarget;
                const name = input.value.trim();
                if (!name) input.value = savedName.current;
                else if (name !== savedName.current) {
                  // The saved name moves only once the server has taken it; a failure puts the
                  // last saved name back in the field.
                  void patch({ name }).then((ok) => {
                    if (ok) savedName.current = name;
                    else input.value = savedName.current;
                  });
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          }
        />
        <SettingsRow
          label="Address"
          description="The workspace address is set when the workspace is created."
          control={<SettingsCode>/w/{workspace.slug}</SettingsCode>}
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
          htmlFor="settings-page-analytics"
          description="Record page views and show view counts to members."
          control={
            <Switch
              id="settings-page-analytics"
              checked={settings.pageAnalyticsEnabled !== false}
              disabled={!canManage}
              onCheckedChange={(v) => setFlag("pageAnalyticsEnabled", v)}
            />
          }
        />
        <SettingsRow
          label="Spell check"
          htmlFor="settings-spellcheck"
          description="Underline spelling, grammar and clarity suggestions as people write. Turning it off hides them for everyone here."
          control={
            <Switch
              id="settings-spellcheck"
              checked={settings.spellcheckEnabled !== false}
              disabled={!canManage}
              onCheckedChange={(v) => setFlag("spellcheckEnabled", v)}
            />
          }
        />
        <SettingsRow
          label="Anonymous form responses"
          htmlFor="settings-anonymous-forms"
          description="Let forms accept responses from people who are not signed in."
          control={
            <Switch
              id="settings-anonymous-forms"
              checked={settings.allowAnonymousForms !== false}
              disabled={!canManage}
              onCheckedChange={(v) => setFlag("allowAnonymousForms", v)}
            />
          }
        />
        <SettingsRow
          label="Admins can open private teamspaces"
          htmlFor="settings-admins-private"
          description="Turn off to keep private teamspaces private from admins too."
          control={
            <Switch
              id="settings-admins-private"
              checked={settings.adminsSeePrivateTeamspaces !== false}
              disabled={!canManage}
              onCheckedChange={(v) => setFlag("adminsSeePrivateTeamspaces", v)}
            />
          }
        />
      </SettingsSection>

      <SettingsSection
        title="Easel Chat"
        description="Channels, group messages and direct messages, and the agents that take part in them."
      >
        <SettingsRow
          label="Easel Chat"
          htmlFor="settings-chat"
          description="Turning it off hides chat for everyone; conversations are kept and come back if you turn it on again."
          control={
            <Switch
              id="settings-chat"
              checked={chatOn}
              disabled={!canManage}
              onCheckedChange={(v) => setFlag("chatEnabled", v)}
            />
          }
        />
        <SettingsRow
          label="Agents in chat"
          htmlFor="settings-chat-agents"
          description="Let people bring Easel Agent and custom agents into conversations; they answer when mentioned or replied to. Which agents exist, their models and spending are set under AI."
          control={
            <Switch
              id="settings-chat-agents"
              checked={chatOn && settings.chatAgents !== false}
              disabled={!canManage || !chatOn}
              onCheckedChange={(v) => setFlag("chatAgents", v)}
            />
          }
        />
        <SettingsRow
          label="Who can bring agents in"
          description="Workspace admins only, or whoever already can: a channel's owners and admins, and anyone in a direct message or group."
          control={
            <Select
              aria-label="Who can bring agents in"
              value={settings.chatAgentAdders === "admins" ? "admins" : "everyone"}
              disabled={!canManage || !chatOn || settings.chatAgents === false}
              onValueChange={(v) => setFlag("chatAgentAdders", v)}
              options={[
                { value: "everyone", label: "Channel owners and members" },
                { value: "admins", label: "Admins only" },
              ]}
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
                  inputMode="numeric"
                  className="w-20 text-right tabular-nums"
                  disabled={!canManage}
                  defaultValue={settings.versionRetention?.[key]}
                  onBlur={(e) => void retention(key, e.currentTarget)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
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
                Start export
              </Button>
            }
          />
        </SettingsSection>
      ) : null}

      {canManage && quotas ? (
        <SettingsSection
          title="Limits"
          description="Set by your workspace's plan."
          actions={
            <Link
              href={workspacePath(workspace.slug, "settings/plan")}
              className="text-[13px] font-medium text-[var(--accent-text)] hover:underline"
            >
              See plan
            </Link>
          }
        >
          <div className="grid grid-cols-2 gap-x-8 sm:grid-cols-4">
            {(
              [
                ["Storage", formatBytes(quotas.storageBytes)],
                ["Largest file", formatBytes(quotas.perFileBytes)],
                ["Pages", quotas.maxPages.toLocaleString()],
                ["Members", quotas.maxMembers.toLocaleString()],
                ["Guests", quotas.maxGuests.toLocaleString()],
                ["Guest invites a day", quotas.guestInvitesPerDay.toLocaleString()],
                ["Exports a day", quotas.exportsPerDay.toLocaleString()],
                ["API tokens each", quotas.apiTokensPerUser.toLocaleString()],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="py-2.5" data-settings-row>
                <div className="text-[12px] leading-4 text-[var(--text-secondary)]">{label}</div>
                <div className="mt-0.5 text-[14px] font-medium leading-5 tabular-nums">{value}</div>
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
