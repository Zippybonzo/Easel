/** Pure rules for leaving a teamspace; the hook lives in `src/ui/app/teamspace-leave.ts`. */

export type LeaveDetail = {
  teamspace: { access: string; defaultRole: string };
  myRole: string | null;
};

const ROLE_WORDS: Record<string, string> = {
  editor: "an editor",
  commenter: "a commenter",
  viewer: "a viewer",
};

/**
 * Whether leaving can be taken back by the person alone: an open teamspace lets anyone join,
 * and joining gives its default role, so Undo restores exactly what they had only when that
 * is the role they hold now (an owner, or someone given more or less, would come back changed).
 */
export function canRejoinAsBefore(detail: LeaveDetail | null): boolean {
  if (!detail?.myRole) return false;
  return (
    detail.teamspace.access === "open" &&
    detail.myRole !== "owner" &&
    detail.myRole === detail.teamspace.defaultRole
  );
}

/** What leaving costs, for the one case that still asks. */
export function leaveDescription(detail: LeaveDetail | null): string {
  if (detail?.teamspace.access === "open") {
    const role = ROLE_WORDS[detail.teamspace.defaultRole];
    return detail.myRole === "owner"
      ? "It leaves your sidebar. You can join again, but not as an owner."
      : `It leaves your sidebar. You can join again${role ? `, as ${role}` : ""}.`;
  }
  return "It leaves your sidebar. Someone has to add you again before you can come back.";
}
