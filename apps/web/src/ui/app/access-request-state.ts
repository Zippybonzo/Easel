import type { InboxItem } from "@/lib/inbox";
import { relativeTime } from "@/lib/time";

export type AccessRequestStatus = "pending" | "granted" | "denied";
export type ApproveRole = "full" | "edit" | "comment" | "view";

/** What the inbox carries about a request: its state now, not when it was asked. */
export type InboxAccessRequest = {
  id: string;
  status: AccessRequestStatus;
  message: string | null;
  guest: boolean;
};

/** A request the viewer can act on, or null for anything else (a teamspace join, a page they can't open). */
export function inboxAccessRequest(item: InboxItem): InboxAccessRequest | null {
  if (item.kind !== "access_request" || !item.page_id) return null;
  const request = (item as InboxItem & { access_request?: InboxAccessRequest }).access_request;
  return request && typeof request.id === "string" ? request : null;
}

/** A request to join a closed teamspace, as the server sees it now. */
export type InboxJoinRequest = {
  teamspaceId: string;
  role: "editor" | "commenter" | "viewer";
  member: boolean;
};

export function inboxJoinRequest(item: InboxItem): InboxJoinRequest | null {
  if (item.kind !== "access_request" || item.page_id || !item.actor_id) return null;
  const join = (item as InboxItem & { join_request?: InboxJoinRequest }).join_request;
  return join && typeof join.teamspaceId === "string" ? join : null;
}

const ROLES: { value: ApproveRole; label: string }[] = [
  { value: "full", label: "Full access" },
  { value: "edit", label: "Can edit" },
  { value: "comment", label: "Can comment" },
  { value: "view", label: "Can view" },
];

/** People are added as "Can edit", as in Share. */
export const DEFAULT_APPROVE_ROLE: ApproveRole = "edit";

/** The roles an approver can give; a guest gets at most "Can edit". */
export const approveRoles = (guest: boolean) =>
  guest ? ROLES.filter((r) => r.value !== "full") : ROLES;

export const roleLabel = (role: string) => ROLES.find((r) => r.value === role)?.label ?? role;

/** "Kit can edit now", for the toast after approving. */
export function approvedSentence(name: string, role: ApproveRole): string {
  if (role === "full") return `${name} has full access now`;
  return `${name} can ${role} now`;
}

/** The no-access screen's state: from the stored request, or what the last ask returned. */
export type NoAccessView =
  | { kind: "ask" }
  | { kind: "pending"; requestedAt: string }
  | { kind: "denied"; decidedAt: string }
  | { kind: "no_approvers" };

export function noAccessView(
  request: { status: "pending" | "denied"; requestedAt: string; updatedAt: string } | null,
): NoAccessView {
  if (!request) return { kind: "ask" };
  return request.status === "pending"
    ? { kind: "pending", requestedAt: request.requestedAt }
    : { kind: "denied", decidedAt: request.updatedAt };
}

/**
 * What the screen says. It never names the page, its owner or who can approve: the person
 * can't open it, so all they learn is whether their request is waiting or was answered.
 */
export function noAccessCopy(
  view: NoAccessView,
  now: Date = new Date(),
): { title: string; description: string; action: "Request access" | "Ask again" | null } {
  switch (view.kind) {
    case "ask":
      return {
        title: "You don't have access to this page",
        description: "Ask for access and the people who can share it will get your request.",
        action: "Request access",
      };
    case "pending":
      return {
        title: "Request sent",
        description: `You asked for access ${relativeTime(view.requestedAt, now)}. You'll get a notification when someone approves it.`,
        action: null,
      };
    case "denied":
      return {
        title: "Your request was denied",
        description: `It was denied ${relativeTime(view.decidedAt, now)}. If you still need this page, ask again and say why.`,
        action: "Ask again",
      };
    case "no_approvers":
      return {
        title: "No one can approve a request for this page",
        description:
          "Nobody who can share it is active in this workspace right now. Ask a workspace owner for help.",
        action: null,
      };
  }
}
