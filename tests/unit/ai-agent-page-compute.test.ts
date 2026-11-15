import { type ComputeInput, computePermission } from "@/server/permissions/compute";
import { describe, expect, it } from "vitest";

/**
 * The rule for an agent's own page (`parent_type = 'agent'`) in isolation. It is not private and
 * has no teamspace, so it takes the ordinary path: a share naming the person, then owners and
 * admins by role, then an "everyone" share.
 */

const base: Omit<ComputeInput, "user"> = {
  page: { id: "p", parentType: "agent", teamspaceId: null, createdBy: null },
  shares: [],
  teamspace: null,
  membershipRole: null,
  isPublished: false,
  adminsSeePrivateTeamspaces: true,
};

const as = (
  role: "owner" | "admin" | "member" | "guest",
  shares: ComputeInput["shares"] = [],
  over: Partial<ComputeInput> = {},
) => computePermission({ ...base, shares, ...over, user: { id: "u", role } });

describe("an agent's page", () => {
  it("is open to owners and admins by role, and to nobody else without a share", () => {
    expect(as("owner")).toBe("full");
    expect(as("admin")).toBe("full");
    expect(as("member")).toBe("none");
    expect(as("guest")).toBe("none");
  });

  it("gives members the role of an 'everyone' share", () => {
    const everyone: ComputeInput["shares"] = [
      { subjectType: "everyone", subjectId: "", role: "view" },
    ];
    expect(as("member", everyone)).toBe("view");
    expect(as("member", [{ subjectType: "everyone", subjectId: "", role: "edit" }])).toBe("edit");
  });

  it("is decided by a share naming the person, whatever their role, with guests capped at edit", () => {
    const named = (role: ComputeInput["shares"][number]["role"]): ComputeInput["shares"] => [
      { subjectType: "user", subjectId: "u", role },
    ];
    expect(as("member", named("full"))).toBe("full");
    expect(as("member", named("view"))).toBe("view");
    expect(as("guest", named("full"))).toBe("edit");
    // A named share can take an admin down as well as a member up.
    expect(as("admin", named("view"))).toBe("view");
  });

  it("is not made visible to a signed-out visitor, but a published one is", () => {
    expect(computePermission({ ...base, user: null })).toBe("none");
    expect(computePermission({ ...base, user: null, isPublished: true })).toBe("view");
  });

  it("is not treated as someone's Private page, whoever 'created' it", () => {
    const page = { ...base.page, createdBy: "someone-else" };
    expect(as("owner", [], { page })).toBe("full");
    expect(as("member", [{ subjectType: "everyone", subjectId: "", role: "view" }], { page })).toBe(
      "view",
    );
  });
});
