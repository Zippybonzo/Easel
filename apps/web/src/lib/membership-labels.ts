export type SwitcherWorkspace = {
  id: string;
  slug: string;
  name: string;
  iconFileId: string | null;
  guildIcon: string | null;
  status: string;
  role: string;
  membershipStatus: string;
  membershipReason: string | null;
};

const REASONS: Record<string, string> = {
  member_quota: "Waiting for a seat",
  no_mapped_role: "Needs a server role",
  left_guild: "Left the server",
  removed_by_admin: "Removed",
  left_workspace: "You left",
  legacy_disabled: "Access disabled",
  suspended_by_operator: "Suspended",
};

export function pausedNote(
  w: Pick<SwitcherWorkspace, "status" | "membershipStatus" | "membershipReason">,
): string | null {
  if (w.membershipStatus !== "active") {
    if (w.membershipReason && REASONS[w.membershipReason]) return REASONS[w.membershipReason]!;
    return w.membershipStatus === "removed" ? "Removed" : "Access paused";
  }
  if (w.status === "suspended") return "Workspace suspended";
  if (w.status === "deleted") return "Workspace deleted";
  return null;
}

export const roleLabel = (role: string): string => role.charAt(0).toUpperCase() + role.slice(1);
