"use client";

import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import { formatBytes } from "@/lib/upload";
import { Button } from "@/ui/button";
import { IconPicker } from "@/ui/emoji-picker";
import { Field, Input, Select, Stack, Switch } from "@/ui/inputs";
import type { PageIconValue } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { useWorkspace } from "../providers";

type WorkspaceOverview = {
  configured: boolean;
  hint: string | null;
  guildLinked: boolean;
  guildName: string | null;
  slug: string;
  quotas: {
    storageBytes: number;
    perFileBytes: number;
    maxPages: number;
    maxMembers: number;
    maxGuests: number;
    guestInvitesPerDay: number;
    exportsPerDay: number;
    apiTokensPerUser: number;
  };
};

export function WorkspaceSettingsForm({
  workspace,
  canManage,
}: {
  workspace: { id: string; name: string; slug: string; settings: any; iconFileId?: string | null };
  canManage: boolean;
}) {
  const { toast } = useToast();
  const { setWorkspace, user } = useWorkspace();
  const [disconnecting, setDisconnecting] = useState(false);
  const [settings, setSettings] = useState(workspace.settings);
  const [iconFileId, setIconFileId] = useState<string | null>(workspace.iconFileId ?? null);
  const [overview, setOverview] = useState<WorkspaceOverview | null>(null);
  const [hook, setHook] = useState<{ configured: boolean; hint: string | null } | null>(null);
  const [hookUrl, setHookUrl] = useState("");

  useEffect(() => {
    if (!canManage) return;
    apiGet<WorkspaceOverview>("/api/workspace/webhook")
      .then((o) => {
        setOverview(o);
        setHook({ configured: o.configured, hint: o.hint });
      })
      .catch(() => {});
  }, [canManage]);

  const patch = async (body: Record<string, unknown>) => {
    const res = await apiPatch<{ workspace: any }>("/api/workspace", body);
    if (res?.workspace) {
      setWorkspace((prev) => ({
        ...prev,
        name: res.workspace.name ?? prev.name,
        iconFileId: res.workspace.iconFileId ?? null,
      }));
      if (body.iconFileId !== undefined) setIconFileId(res.workspace.iconFileId ?? null);
    }
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
    toast("Saved");
  };

  const iconValue: PageIconValue = iconFileId ? { type: "file", fileId: iconFileId } : null;

  return (
    <div>
      <Stack label="Icon">
        <Popover>
          <PopoverTrigger asChild disabled={!canManage}>
            <button
              type="button"
              className="flex h-12 w-12 items-center justify-center rounded-[10px] hover:bg-[var(--bg-hover)]"
              title="Change workspace icon"
            >
              {iconFileId ? (
                <img
                  src={`/api/files/${iconFileId}?v=thumb`}
                  alt=""
                  className="h-10 w-10 rounded-[8px] object-cover"
                />
              ) : (
                <span className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-[var(--accent)] text-[18px] font-bold text-white">
                  {workspace.name.slice(0, 1).toUpperCase()}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent>
            <IconPicker
              value={iconValue}
              onChange={async (next) => {
                const fileId = next?.type === "file" ? next.fileId : null;
                setIconFileId(fileId);
                await patch({ iconFileId: fileId });
                window.dispatchEvent(new Event("easel:sidebar-refresh"));
              }}
              onRemove={async () => {
                setIconFileId(null);
                await patch({ iconFileId: null });
                window.dispatchEvent(new Event("easel:sidebar-refresh"));
              }}
            />
          </PopoverContent>
        </Popover>
      </Stack>

      <Stack label="Name">
        <Input
          defaultValue={workspace.name}
          disabled={!canManage}
          onBlur={(e) => patch({ name: e.target.value })}
        />
      </Stack>

      {overview && !overview.guildLinked ? (
        <Stack
          label="Discord server"
          description="Not connected. People join with invite links from Settings → People, and can still sign in with Discord."
        >
          <div className="text-[14px] text-[var(--text-secondary)]">
            No server <span className="text-[var(--text-tertiary)]">· /w/{workspace.slug}</span>
          </div>
        </Stack>
      ) : (
        <>
          <Stack
            label="Discord server"
            description="Members of this server can sign in, and roles sync from it. Invite links work alongside it."
          >
            <div className="flex items-center gap-3 text-[14px]">
              <span className="min-w-0 truncate">
                {overview?.guildName ?? "Connected server"}{" "}
                <span className="text-[var(--text-tertiary)]">· /w/{workspace.slug}</span>
              </span>
              {user.role === "owner" && overview?.guildLinked ? (
                <Button
                  size="xs"
                  variant="subtle"
                  className="ml-auto shrink-0"
                  disabled={disconnecting}
                  onClick={async () => {
                    if (
                      !confirm(
                        "Disconnect the Discord server? Everyone keeps their access and role, roles stop syncing from Discord, and new people join with invite links.",
                      )
                    )
                      return;
                    setDisconnecting(true);
                    try {
                      await apiDelete("/api/workspace/discord");
                      setOverview((prev) =>
                        prev ? { ...prev, guildLinked: false, guildName: null } : prev,
                      );
                      toast("Discord server disconnected");
                    } catch (e) {
                      toast(e instanceof ApiError ? e.message : "Could not disconnect", {
                        tone: "error",
                      });
                    } finally {
                      setDisconnecting(false);
                    }
                  }}
                >
                  Disconnect
                </Button>
              ) : null}
            </div>
          </Stack>

          <Stack
            label="Discord invite link"
            description="Shown to people who are not in the server yet."
          >
            <Input
              defaultValue={settings.discordInviteUrl ?? ""}
              disabled={!canManage}
              placeholder="https://discord.gg/…"
              onBlur={(e) => patch({ settings: { discordInviteUrl: e.target.value } })}
            />
          </Stack>
        </>
      )}

      <section className="mt-6 border-t border-[var(--border)] pt-4">
        <h2 className="mb-1 text-[15px] font-semibold">Version history</h2>
        <Field
          label="Keep every version for"
          description="Days before versions are thinned to one a day."
        >
          <Input
            type="number"
            className="w-24"
            disabled={!canManage}
            defaultValue={settings.versionRetention.fullDays}
            onBlur={(e) =>
              patch({
                settings: {
                  versionRetention: {
                    ...settings.versionRetention,
                    fullDays: Number(e.target.value),
                  },
                },
              })
            }
          />
        </Field>
        <Field
          label="Daily versions for"
          description="Days before versions are thinned to one a week."
        >
          <Input
            type="number"
            className="w-24"
            disabled={!canManage}
            defaultValue={settings.versionRetention.dailyDays}
            onBlur={(e) =>
              patch({
                settings: {
                  versionRetention: {
                    ...settings.versionRetention,
                    dailyDays: Number(e.target.value),
                  },
                },
              })
            }
          />
        </Field>
        <Field label="Weekly versions for" description="Days before old versions are removed.">
          <Input
            type="number"
            className="w-24"
            disabled={!canManage}
            defaultValue={settings.versionRetention.weeklyDays}
            onBlur={(e) =>
              patch({
                settings: {
                  versionRetention: {
                    ...settings.versionRetention,
                    weeklyDays: Number(e.target.value),
                  },
                },
              })
            }
          />
        </Field>
      </section>

      <section className="mt-6 border-t border-[var(--border)] pt-4">
        <h2 className="mb-1 text-[15px] font-semibold">Access</h2>
        <Field
          label="Admins can open private teamspaces"
          description="Turn off to keep private teamspaces private from admins too."
        >
          <Switch
            checked={settings.adminsSeePrivateTeamspaces !== false}
            disabled={!canManage}
            onCheckedChange={(v) => {
              setSettings((s: any) => ({ ...s, adminsSeePrivateTeamspaces: v }));
              patch({ settings: { adminsSeePrivateTeamspaces: v } });
            }}
          />
        </Field>
        <Field
          label="Anonymous form responses"
          description="Allow forms to accept responses without sign-in."
        >
          <Switch
            checked={settings.allowAnonymousForms !== false}
            disabled={!canManage}
            onCheckedChange={(v) => {
              setSettings((s: any) => ({ ...s, allowAnonymousForms: v }));
              patch({ settings: { allowAnonymousForms: v } });
            }}
          />
        </Field>
        <Field
          label="Page analytics"
          description="Record page views and show view counts to members."
        >
          <Switch
            checked={settings.pageAnalyticsEnabled !== false}
            disabled={!canManage}
            onCheckedChange={(v) => {
              setSettings((s: any) => ({ ...s, pageAnalyticsEnabled: v }));
              patch({ settings: { pageAnalyticsEnabled: v } });
            }}
          />
        </Field>
        <Field label="Week starts on">
          <Select
            value={String(settings.startWeekOn ?? 1)}
            disabled={!canManage}
            onValueChange={(v) => patch({ settings: { startWeekOn: Number(v) } })}
            options={[
              { value: "1", label: "Monday" },
              { value: "0", label: "Sunday" },
            ]}
          />
        </Field>
      </section>

      {canManage ? (
        <section className="mt-6 border-t border-[var(--border)] pt-4">
          <h2 className="mb-1 text-[15px] font-semibold">Discord notifications</h2>
          <p className="mb-2 text-[12px] text-[var(--text-secondary)]">
            Form responses can post to a Discord channel through a webhook. The address is never
            shown again after you save it.
          </p>
          {hook?.configured ? (
            <div className="mb-2 flex items-center gap-2 text-[14px]">
              <span className="text-[var(--text-secondary)]">Configured</span>
              <code className="rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono text-[12px]">
                {hook.hint}
              </code>
              <Button
                size="xs"
                variant="subtle"
                onClick={async () => {
                  const res = await apiPost<{ ok: boolean }>("/api/workspace/webhook/test").catch(
                    () => ({ ok: false }),
                  );
                  toast(res.ok ? "Test message sent" : "Discord did not accept the message", {
                    tone: res.ok ? "success" : "error",
                  });
                }}
              >
                Send a test
              </Button>
              <Button
                size="xs"
                variant="danger"
                onClick={async () => {
                  await apiDelete("/api/workspace/webhook");
                  setHook({ configured: false, hint: null });
                  toast("Webhook removed");
                }}
              >
                Remove
              </Button>
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            <Input
              type="password"
              autoComplete="off"
              placeholder="https://discord.com/api/webhooks/…"
              value={hookUrl}
              onChange={(e) => setHookUrl(e.target.value)}
            />
            <Button
              size="md"
              variant="outline"
              disabled={!hookUrl.trim()}
              onClick={async () => {
                try {
                  const res = await apiPut<{ configured: boolean; hint: string }>(
                    "/api/workspace/webhook",
                    { url: hookUrl.trim() },
                  );
                  setHook({ configured: res.configured, hint: res.hint });
                  setHookUrl("");
                  toast("Webhook saved");
                } catch (e) {
                  toast(e instanceof ApiError ? e.message : "Could not save the webhook", {
                    tone: "error",
                  });
                }
              }}
            >
              {hook?.configured ? "Replace" : "Save"}
            </Button>
          </div>
        </section>
      ) : null}

      {canManage && overview?.quotas ? (
        <section className="mt-6 border-t border-[var(--border)] pt-4">
          <h2 className="mb-1 text-[15px] font-semibold">Limits</h2>
          <p className="mb-2 text-[12px] text-[var(--text-secondary)]">
            Set by the Easel platform admins. Ask them if you need more room.
          </p>
          <Field label="Storage">{formatBytes(overview.quotas.storageBytes)}</Field>
          <Field label="Largest file">{formatBytes(overview.quotas.perFileBytes)}</Field>
          <Field label="Pages">{overview.quotas.maxPages.toLocaleString()}</Field>
          <Field label="Members">{overview.quotas.maxMembers}</Field>
          <Field label="Guests">{overview.quotas.maxGuests}</Field>
          <Field label="Guest invites per day">{overview.quotas.guestInvitesPerDay}</Field>
          <Field label="Exports per day">{overview.quotas.exportsPerDay}</Field>
          <Field label="API tokens per person">{overview.quotas.apiTokensPerUser}</Field>
        </section>
      ) : null}

      {canManage ? (
        <section className="mt-6 border-t border-[var(--border)] pt-4">
          <h2 className="mb-2 text-[15px] font-semibold">Export</h2>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await apiPost("/api/export/workspace.zip");
              toast("Export queued — you will get a notification when it is ready");
            }}
          >
            Export the whole workspace
          </Button>
        </section>
      ) : null}
    </div>
  );
}
