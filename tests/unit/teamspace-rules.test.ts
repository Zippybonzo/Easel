import {
  defaultTeamspaceSettings,
  mergeTeamspaceSettings,
  normalizeTeamspaceSettings,
} from "@/lib/teamspace-settings";
import {
  canInviteToTeamspace,
  canManageTeamspace,
  canSetTeamspaceMember,
  joinOutcome,
  leavesTeamspaceOwnerless,
} from "@/server/permissions/teamspace-rules";
import { describe, expect, it } from "vitest";

const actor = (
  workspaceRole: "owner" | "admin" | "member" | "guest",
  membershipRole: "owner" | "editor" | "commenter" | "viewer" | null = null,
) => ({ workspaceRole, membershipRole });

describe("teamspace management", () => {
  it("is for workspace admins and teamspace owners", () => {
    expect(canManageTeamspace(actor("owner"))).toBe(true);
    expect(canManageTeamspace(actor("admin"))).toBe(true);
    expect(canManageTeamspace(actor("member", "owner"))).toBe(true);
    expect(canManageTeamspace(actor("member", "editor"))).toBe(false);
    expect(canManageTeamspace(actor("member"))).toBe(false);
    expect(canManageTeamspace(actor("guest", "owner"))).toBe(false);
  });
});

describe("inviting", () => {
  it("lets editors invite only when the teamspace allows it", () => {
    expect(canInviteToTeamspace(actor("member", "editor"), "owners")).toBe(false);
    expect(canInviteToTeamspace(actor("member", "editor"), "members")).toBe(true);
    expect(canInviteToTeamspace(actor("member", "viewer"), "members")).toBe(false);
    expect(canInviteToTeamspace(actor("member"), "members")).toBe(false);
    expect(canInviteToTeamspace(actor("guest", "editor"), "members")).toBe(false);
    expect(canInviteToTeamspace(actor("member", "owner"), "owners")).toBe(true);
  });

  it("never lets inviters make owners or change existing members", () => {
    const editor = actor("member", "editor");
    expect(
      canSetTeamspaceMember(editor, "members", { role: "editor", targetIsMember: false }),
    ).toBe(true);
    expect(canSetTeamspaceMember(editor, "members", { role: "owner", targetIsMember: false })).toBe(
      false,
    );
    expect(canSetTeamspaceMember(editor, "members", { role: "viewer", targetIsMember: true })).toBe(
      false,
    );
    expect(
      canSetTeamspaceMember(actor("admin"), "owners", { role: "owner", targetIsMember: true }),
    ).toBe(true);
  });
});

describe("joining", () => {
  it("depends on access and role", () => {
    expect(joinOutcome(actor("member"), "open")).toBe("join");
    expect(joinOutcome(actor("member"), "closed")).toBe("request");
    expect(joinOutcome(actor("member"), "private")).toBe("forbidden");
    expect(joinOutcome(actor("admin"), "private")).toBe("join");
    expect(joinOutcome(actor("member", "viewer"), "closed")).toBe("member");
    expect(joinOutcome(actor("guest"), "open")).toBe("forbidden");
  });
});

describe("last owner", () => {
  it("stops the only owner leaving or stepping down", () => {
    expect(leavesTeamspaceOwnerless(["a"], "a", null)).toBe(true);
    expect(leavesTeamspaceOwnerless(["a"], "a", "editor")).toBe(true);
    expect(leavesTeamspaceOwnerless(["a"], "a", "owner")).toBe(false);
    expect(leavesTeamspaceOwnerless(["a", "b"], "a", null)).toBe(false);
    expect(leavesTeamspaceOwnerless(["a"], "b", null)).toBe(false);
  });
});

describe("teamspace settings", () => {
  it("normalises stored JSON and strings", () => {
    expect(normalizeTeamspaceSettings(null)).toEqual(defaultTeamspaceSettings());
    expect(normalizeTeamspaceSettings("{bad")).toEqual(defaultTeamspaceSettings());
    const s = normalizeTeamspaceSettings(
      JSON.stringify({
        color: "teal",
        sort: "edited",
        showNested: false,
        invite: "everyone",
        cover: "<script>",
        pinnedPageIds: ["a", "a", "b", 3, "c d"],
      }),
    );
    expect(s.color).toBeNull();
    expect(s.sort).toBe("edited");
    expect(s.showNested).toBe(false);
    expect(s.invite).toBe("owners");
    expect(s.cover).toBeNull();
    expect(s.pinnedPageIds).toEqual(["a", "b"]);
  });

  it("merges patches", () => {
    const s = mergeTeamspaceSettings(defaultTeamspaceSettings(), {
      color: "blue",
      sort: "nope" as any,
    });
    expect(s.color).toBe("blue");
    expect(s.sort).toBe("manual");
  });
});
