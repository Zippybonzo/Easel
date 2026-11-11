"use client";

import { ApiError, apiDelete, apiPatch, apiPost, apiPut } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button, iconButtonClass } from "@/ui/button";
import { RefreshCw, Trash2, UserCog } from "@/ui/icons";
import { Input, Select, Switch } from "@/ui/inputs";
import { EntriesContextMenu } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import {
  SettingsEmpty,
  SettingsNote,
  SettingsRow,
  SettingsSection,
  SettingsSkeleton,
  SettingsTable,
} from "./primitives";
import { usePolicy } from "./use-policy";

const MAPPING_ROLES = [
  { value: "admin", label: "Admin" },
  { value: "member", label: "Member" },
  { value: "guest", label: "Guest" },
];

type Mapping = { discordRoleId: string; workspaceRole: string; label?: string | null };

export function IdentitySettings({
  workspace,
  mappings,
  guildRoles,
  isOwner,
}: {
  workspace: {
    slug: string;
    discordGuildId: string | null;
    discordGuildName: string | null;
    lastSyncAt?: string | null;
    settingsJson?: { discordInviteUrl?: string };
  };
  mappings: Mapping[];
  guildRoles: { id: string; name: string }[];
  isOwner: boolean;
}) {
  const { toast } = useToast();
  const { policy, update } = usePolicy();
  const [linked, setLinked] = useState(!!workspace.discordGuildId);
  const [disconnecting, setDisconnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [roleMappings, setRoleMappings] = useState<Mapping[]>(mappings);

  const changeMapping = async (mapping: Mapping, workspaceRole: string) => {
    try {
      await apiPut("/api/role-mappings", { discordRoleId: mapping.discordRoleId, workspaceRole });
      setRoleMappings((prev) =>
        prev.map((x) => (x.discordRoleId === mapping.discordRoleId ? { ...x, workspaceRole } : x)),
      );
    } catch {
      toast("Could not change the mapping", { tone: "error" });
    }
  };

  const removeMapping = async (mapping: Mapping) => {
    try {
      await apiDelete(`/api/role-mappings?discordRoleId=${mapping.discordRoleId}`);
      setRoleMappings((prev) => prev.filter((x) => x.discordRoleId !== mapping.discordRoleId));
    } catch {
      toast("Could not remove the mapping", { tone: "error" });
    }
  };

  const roleName = (m: Mapping) =>
    guildRoles.find((r) => r.id === m.discordRoleId)?.name ?? m.label ?? m.discordRoleId;

  return (
    <>
      <SettingsSection title="Joining and sign-in">
        {policy ? (
          <>
            <SettingsRow
              label="Discord sign-in"
              description="Anyone can sign in with Discord. It cannot be turned off."
              control={<span className="text-[13px] text-[var(--text-secondary)]">Always on</span>}
            />
            <SettingsRow
              label="Invite links"
              description="Let people join as members with a link from Settings, People. Turning this off stops every existing link from working."
              control={
                <Switch
                  checked={policy.allowJoinLinks}
                  onCheckedChange={(v) => void update({ allowJoinLinks: v })}
                />
              }
            />
            <SettingsRow
              label="Sign up with a password"
              description="Let people without Discord create an account with a username and password from an invite link. Existing password sign-ins keep working."
              control={
                <Switch
                  checked={policy.allowPasswordSignup}
                  disabled={!policy.allowJoinLinks}
                  onCheckedChange={(v) => void update({ allowPasswordSignup: v })}
                />
              }
            />
          </>
        ) : (
          <SettingsSkeleton />
        )}
      </SettingsSection>

      <SettingsSection
        title="Discord server"
        description="Members of a linked server can sign in, and their workspace role follows their Discord roles."
        actions={
          linked ? (
            <Button
              size="sm"
              variant="subtle"
              loading={syncing}
              onClick={async () => {
                setSyncing(true);
                try {
                  const res = await apiPost<{ synced: number; removed: number }>(
                    "/api/members/resync-roles",
                  );
                  toast(`Synced ${res.synced} members, paused ${res.removed}`);
                } catch {
                  toast("Could not reach Discord", { tone: "error" });
                } finally {
                  setSyncing(false);
                }
              }}
            >
              {syncing ? null : <RefreshCw size={14} />}
              Resync now
            </Button>
          ) : null
        }
      >
        <SettingsRow
          label={linked ? (workspace.discordGuildName ?? "Connected server") : "No server linked"}
          description={
            linked
              ? workspace.lastSyncAt
                ? `Roles last synced ${relativeTime(workspace.lastSyncAt)}. They also resync every hour.`
                : "Roles resync every hour."
              : "People join with invite links and can still sign in with Discord."
          }
          control={
            isOwner && linked ? (
              <Button
                size="sm"
                variant="outline"
                loading={disconnecting}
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
                    setLinked(false);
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
            ) : null
          }
        />
        {linked ? (
          <SettingsRow
            label="Server invite link"
            htmlFor="settings-discord-invite"
            description="Shown to people who are not in the server yet."
            control={
              <Input
                id="settings-discord-invite"
                className="w-[260px]"
                defaultValue={workspace.settingsJson?.discordInviteUrl ?? ""}
                placeholder="https://discord.gg/…"
                onBlur={async (e) => {
                  const url = e.target.value.trim();
                  if (url === (workspace.settingsJson?.discordInviteUrl ?? "")) return;
                  try {
                    await apiPatch("/api/workspace", { settings: { discordInviteUrl: url } });
                    toast("Saved");
                  } catch {
                    toast("Enter a full link, like https://discord.gg/abc", { tone: "error" });
                  }
                }}
              />
            }
          />
        ) : null}
      </SettingsSection>

      {linked ? (
        <SettingsSection
          title="Role mapping"
          description="Give people a workspace role from their Discord roles. The highest mapped role wins. Server owners and people with Manage Server become owners and admins."
        >
          {roleMappings.length ? (
            <SettingsTable>
              <div data-head className="gap-3">
                <span className="min-w-0 flex-1">Discord role</span>
                <span className="w-[140px]">Workspace role</span>
                <span className="w-7" />
              </div>
              {roleMappings.map((mapping) => (
                <EntriesContextMenu
                  key={mapping.discordRoleId}
                  entries={[
                    {
                      type: "sub",
                      label: "Change role",
                      icon: <UserCog size={15} />,
                      entries: [
                        {
                          type: "radios",
                          value: mapping.workspaceRole,
                          onChange: (role) => void changeMapping(mapping, role),
                          options: MAPPING_ROLES,
                        },
                      ],
                    },
                    { type: "separator" },
                    {
                      type: "item",
                      label: "Remove mapping",
                      icon: <Trash2 size={15} />,
                      danger: true,
                      onSelect: () => void removeMapping(mapping),
                    },
                  ]}
                >
                  <div data-tr className="gap-3">
                    <span className="min-w-0 flex-1 truncate">@{roleName(mapping)}</span>
                    <span className="w-[140px]">
                      <Select
                        className="-ml-2"
                        value={mapping.workspaceRole}
                        onValueChange={(role) => void changeMapping(mapping, role)}
                        options={MAPPING_ROLES}
                      />
                    </span>
                    <button
                      type="button"
                      className={iconButtonClass}
                      aria-label={`Remove mapping for ${roleName(mapping)}`}
                      onClick={() => void removeMapping(mapping)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </EntriesContextMenu>
              ))}
            </SettingsTable>
          ) : (
            <SettingsEmpty>No Discord roles are mapped yet.</SettingsEmpty>
          )}
          {guildRoles.length ? (
            <div className="pt-2">
              <Select
                value=""
                placeholder="Add a Discord role"
                onValueChange={async (discordRoleId) => {
                  try {
                    await apiPut("/api/role-mappings", {
                      discordRoleId,
                      workspaceRole: "member",
                      label: guildRoles.find((r) => r.id === discordRoleId)?.name,
                    });
                    setRoleMappings((prev) => [
                      ...prev,
                      { discordRoleId, workspaceRole: "member" },
                    ]);
                  } catch {
                    toast("Could not add the mapping", { tone: "error" });
                  }
                }}
                className="-ml-2 text-[var(--text-secondary)]"
                options={guildRoles
                  .filter((r) => !roleMappings.some((m) => m.discordRoleId === r.id))
                  .map((r) => ({ value: r.id, label: r.name }))}
              />
            </div>
          ) : (
            <SettingsNote>The Easel bot needs to be in your server to list its roles.</SettingsNote>
          )}
        </SettingsSection>
      ) : null}
    </>
  );
}
