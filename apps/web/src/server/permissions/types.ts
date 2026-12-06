export const permissionLevels = ["none", "view", "comment", "edit", "full"] as const;
export type PermissionLevel = (typeof permissionLevels)[number];

const RANK: Record<PermissionLevel, number> = { none: 0, view: 1, comment: 2, edit: 3, full: 4 };

export const rank = (l: PermissionLevel) => RANK[l];
export const atLeast = (actual: PermissionLevel, required: PermissionLevel) =>
  RANK[actual] >= RANK[required];
export const highest = (...levels: PermissionLevel[]): PermissionLevel =>
  levels.reduce((a, b) => (RANK[a] >= RANK[b] ? a : b), "none");
export const lowest = (a: PermissionLevel, b: PermissionLevel): PermissionLevel =>
  RANK[a] <= RANK[b] ? a : b;

export const teamspaceRoleToLevel = (
  role: "owner" | "editor" | "commenter" | "viewer",
): PermissionLevel =>
  role === "owner"
    ? "full"
    : role === "editor"
      ? "edit"
      : role === "commenter"
        ? "comment"
        : "view";

export const shareRoleToLevel = (
  role: "full" | "edit" | "comment" | "view" | "none",
): PermissionLevel => role;

export const canEdit = (l: PermissionLevel) => atLeast(l, "edit");
export const canComment = (l: PermissionLevel) => atLeast(l, "comment");
export const canView = (l: PermissionLevel) => atLeast(l, "view");
export const canShare = (l: PermissionLevel) => l === "full";
