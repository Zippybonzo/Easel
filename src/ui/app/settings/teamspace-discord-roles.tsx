"use client";

import { ApiError, apiDelete, apiGet, apiPut } from "@/lib/fetcher";
import { Link2, Trash2 } from "@/ui/icons";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useState } from "react";
import { SettingsEmpty, SettingsNote, SettingsTable, rowDangerActionClass } from "./primitives";

const GRANTED_ROLES = [
  { value: "owner", label: "Teamspace owner" },
  { value: "editor", label: "Can edit" },
  { value: "commenter", label: "Can comment" },
  { value: "viewer", label: "Can view" },
];

type Mapping = { discordRoleId: string; grantedRole: string };
type GuildRole = { id: string; name: string; position?: number };
type Loaded = { mappings: Mapping[]; guildRoles: GuildRole[] };

/**
 * Which Discord roles give people a place in one teamspace, and with what permission. People
 * are added the next time they sign in or roles resync; nobody already in the teamspace loses
 * or changes access because of a mapping.
 */
export function TeamspaceDiscordRoles({ teamspaceId }: { teamspaceId: string }) {
  const { toast } = useToast();
  const [state, setState] = useState<Loaded | "loading" | "unavailable">("loading");

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    apiGet<Loaded>(`/api/teamspaces/${teamspaceId}/discord-roles`)
      .then((r) => {
        if (!cancelled) setState({ mappings: r.mappings, guildRoles: r.guildRoles });
      })
      .catch(() => {
        if (!cancelled) setState("unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [teamspaceId]);

  if (state === "loading" || state === "unavailable") return null;
  const { mappings, guildRoles } = state;
  const base = `/api/teamspaces/${teamspaceId}/discord-roles`;
  const fail = (e: unknown, fallback: string) =>
    toast(e instanceof ApiError ? e.message : fallback, { tone: "error" });
  const update = (next: (m: Mapping[]) => Mapping[]) =>
    setState((s) => (typeof s === "object" ? { ...s, mappings: next(s.mappings) } : s));

  const roleName = (id: string) => guildRoles.find((r) => r.id === id)?.name ?? id;
  const unmapped = guildRoles
    .filter((r) => !mappings.some((m) => m.discordRoleId === r.id))
    // @everyone has the guild id as its role id; members never "hold" it, so it can't match.
    .filter((r) => r.name !== "@everyone")
    .sort((a, b) => (b.position ?? 0) - (a.position ?? 0));

  const save = async (discordRoleId: string, grantedRole: string, added: boolean) => {
    try {
      await apiPut(base, { discordRoleId, grantedRole });
      update((prev) =>
        added
          ? [...prev, { discordRoleId, grantedRole }]
          : prev.map((m) => (m.discordRoleId === discordRoleId ? { ...m, grantedRole } : m)),
      );
    } catch (e) {
      fail(e, added ? "Could not add the mapping" : "Could not change the mapping");
    }
  };

  const remove = async (discordRoleId: string) => {
    try {
      await apiDelete(`${base}?discordRoleId=${encodeURIComponent(discordRoleId)}`);
      update((prev) => prev.filter((m) => m.discordRoleId !== discordRoleId));
    } catch (e) {
      fail(e, "Could not remove the mapping");
    }
  };

  return (
    <div className="flex flex-col">
      {mappings.length ? (
        <SettingsTable>
          <div data-head className="gap-3">
            <span className="min-w-0 flex-1">Discord role</span>
            <span className="w-[150px]">Permission</span>
            <span className="w-7 shrink-0" />
          </div>
          {mappings.map((m) => (
            <div key={m.discordRoleId} data-tr data-compact className="group gap-3">
              <span className="min-w-0 flex-1 truncate text-[14px]">
                @{roleName(m.discordRoleId)}
              </span>
              <span className="w-[150px]">
                <Select
                  className="-ml-2"
                  value={m.grantedRole}
                  onValueChange={(role) => void save(m.discordRoleId, role, false)}
                  options={GRANTED_ROLES}
                />
              </span>
              <Tooltip label="Remove mapping">
                <button
                  type="button"
                  className={rowDangerActionClass}
                  aria-label={`Remove mapping for ${roleName(m.discordRoleId)}`}
                  onClick={() => void remove(m.discordRoleId)}
                >
                  <Trash2 size={15} />
                </button>
              </Tooltip>
            </div>
          ))}
        </SettingsTable>
      ) : (
        <SettingsEmpty
          icon={<Link2 size={16} />}
          description="Add a Discord role to give everyone who holds it a place in this teamspace."
        >
          No Discord roles are mapped
        </SettingsEmpty>
      )}
      {!guildRoles.length ? (
        <SettingsNote>
          Link a Discord server in Settings → Identity, and add the Easel bot to it, to map its
          roles.
        </SettingsNote>
      ) : unmapped.length ? (
        <div className="pt-2">
          <Select
            key={`${teamspaceId}-${mappings.length}`}
            value=""
            placeholder="Add a Discord role"
            className="-ml-2 font-medium text-[var(--text-secondary)]"
            onValueChange={(id) => void save(id, "editor", true)}
            options={unmapped.map((r) => ({ value: r.id, label: r.name }))}
          />
        </div>
      ) : null}
      <SettingsNote>
        People are added when they sign in or roles resync. Anyone already in the teamspace keeps
        the access they have.
      </SettingsNote>
    </div>
  );
}
