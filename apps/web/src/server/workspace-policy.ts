import { forbidden } from "@/lib/errors";
import type { WorkspaceRole, WorkspaceSettings } from "./db/schema";

export type PublishingPolicy = "members" | "admins" | "off";
export type GuestInvitePolicy = "members" | "admins" | "off";
export type AdminOrMembers = "members" | "admins";

export type WorkspacePolicy = {
  publishing: PublishingPolicy;
  allowSearchIndexing: boolean;
  guestInvites: GuestInvitePolicy;
  exports: AdminOrMembers;
  teamspaceCreation: AdminOrMembers;
  defaultTeamspaceIds: string[];
  allowJoinLinks: boolean;
  allowPasswordSignup: boolean;
};

export const DEFAULT_POLICY: WorkspacePolicy = {
  publishing: "members",
  allowSearchIndexing: true,
  guestInvites: "members",
  exports: "members",
  teamspaceCreation: "members",
  defaultTeamspaceIds: [],
  allowJoinLinks: true,
  allowPasswordSignup: true,
};

type SettingsLike = Partial<WorkspaceSettings> | null | undefined;

export function policyOf(settings: SettingsLike): WorkspacePolicy {
  const s = (settings ?? {}) as Partial<WorkspaceSettings>;
  return {
    publishing: s.publishing ?? DEFAULT_POLICY.publishing,
    allowSearchIndexing: s.allowSearchIndexing ?? DEFAULT_POLICY.allowSearchIndexing,
    guestInvites: s.guestInvites ?? DEFAULT_POLICY.guestInvites,
    exports: s.exports ?? DEFAULT_POLICY.exports,
    teamspaceCreation: s.teamspaceCreation ?? DEFAULT_POLICY.teamspaceCreation,
    defaultTeamspaceIds: Array.isArray(s.defaultTeamspaceIds) ? s.defaultTeamspaceIds : [],
    allowJoinLinks: s.allowJoinLinks ?? DEFAULT_POLICY.allowJoinLinks,
    allowPasswordSignup: s.allowPasswordSignup ?? DEFAULT_POLICY.allowPasswordSignup,
  };
}

const isAdmin = (role: WorkspaceRole | null | undefined) => role === "owner" || role === "admin";

const allows = (rule: AdminOrMembers | "off", role: WorkspaceRole | null | undefined) =>
  rule === "off" ? false : rule === "admins" ? isAdmin(role) : !!role && role !== "guest";

export const publicSharingEnabled = (settings: SettingsLike) =>
  policyOf(settings).publishing !== "off";

export function canPublish(settings: SettingsLike, role: WorkspaceRole | null | undefined) {
  const rule = policyOf(settings).publishing;
  if (rule === "off") return false;
  if (rule === "admins") return isAdmin(role);
  return true;
}

export function requireCanPublish(settings: SettingsLike, role: WorkspaceRole | null | undefined) {
  const rule = policyOf(settings).publishing;
  if (rule === "off") throw forbidden("Publishing to the web is turned off in this workspace");
  if (!canPublish(settings, role))
    throw forbidden("Only workspace admins can publish pages in this workspace");
}

export function requireCanInviteGuests(
  settings: SettingsLike,
  role: WorkspaceRole | null | undefined,
) {
  const rule = policyOf(settings).guestInvites;
  if (rule === "off") throw forbidden("Guest invites are turned off in this workspace");
  if (!allows(rule, role)) throw forbidden("Only workspace admins can invite guests here");
}

export function canExport(settings: SettingsLike, role: WorkspaceRole | null | undefined) {
  return policyOf(settings).exports === "members" || isAdmin(role);
}

export function requireCanExport(settings: SettingsLike, role: WorkspaceRole | null | undefined) {
  if (!canExport(settings, role))
    throw forbidden("Only workspace admins can export from this workspace");
}

export function requireCanCreateTeamspace(
  settings: SettingsLike,
  role: WorkspaceRole | null | undefined,
) {
  if (role === "guest") throw forbidden("Guests cannot create teamspaces");
  if (!allows(policyOf(settings).teamspaceCreation, role))
    throw forbidden("Only workspace admins can create teamspaces here");
}

export const searchIndexingAllowed = (settings: SettingsLike, pageAllows: boolean) =>
  pageAllows && policyOf(settings).allowSearchIndexing;
