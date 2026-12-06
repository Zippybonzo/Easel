import { type ComputeInput, computePermission } from "@/server/permissions/compute";
import {
  atLeast,
  canEdit,
  canShare,
  highest,
  teamspaceRoleToLevel,
} from "@/server/permissions/types";
import { describe, expect, it } from "vitest";

const base: ComputeInput = {
  user: { id: "u1", role: "member" },
  page: { id: "p1", parentType: "teamspace", teamspaceId: "t1", createdBy: "u2" },
  shares: [],
  teamspace: { id: "t1", access: "open", defaultRole: "editor" },
  membershipRole: null,
  isPublished: false,
  adminsSeePrivateTeamspaces: true,
};

const withInput = (patch: Partial<ComputeInput>): ComputeInput => ({ ...base, ...patch });

describe("permission helpers", () => {
  it("ranks levels", () => {
    expect(atLeast("edit", "comment")).toBe(true);
    expect(atLeast("view", "edit")).toBe(false);
    expect(highest("view", "full", "comment")).toBe("full");
    expect(canEdit("full")).toBe(true);
    expect(canShare("edit")).toBe(false);
  });

  it("maps teamspace roles to levels", () => {
    expect(teamspaceRoleToLevel("owner")).toBe("full");
    expect(teamspaceRoleToLevel("editor")).toBe("edit");
    expect(teamspaceRoleToLevel("commenter")).toBe("comment");
    expect(teamspaceRoleToLevel("viewer")).toBe("view");
  });
});

describe("permission matrix", () => {
  it("gives owners full access everywhere", () => {
    expect(computePermission(withInput({ user: { id: "u1", role: "owner" } }))).toBe("full");
    expect(
      computePermission(
        withInput({
          user: { id: "u1", role: "owner" },
          teamspace: { id: "t1", access: "private", defaultRole: "editor" },
        }),
      ),
    ).toBe("full");
  });

  it("gives admins full access unless private teamspaces are restricted", () => {
    const privateSpace = { id: "t1", access: "private" as const, defaultRole: "editor" as const };
    expect(
      computePermission(withInput({ user: { id: "u1", role: "admin" }, teamspace: privateSpace })),
    ).toBe("full");
    expect(
      computePermission(
        withInput({
          user: { id: "u1", role: "admin" },
          teamspace: privateSpace,
          adminsSeePrivateTeamspaces: false,
        }),
      ),
    ).toBe("none");
    expect(
      computePermission(
        withInput({
          user: { id: "u1", role: "admin" },
          teamspace: privateSpace,
          adminsSeePrivateTeamspaces: false,
          membershipRole: "commenter",
        }),
      ),
    ).toBe("comment");
  });

  it("prefers an explicit user share over everything else", () => {
    expect(
      computePermission(
        withInput({
          shares: [{ subjectType: "user", subjectId: "u1", role: "view" }],
          membershipRole: "editor",
        }),
      ),
    ).toBe("view");
  });

  it("uses the teamspace default for open teamspaces", () => {
    expect(computePermission(base)).toBe("edit");
    expect(
      computePermission(
        withInput({ teamspace: { id: "t1", access: "open", defaultRole: "viewer" } }),
      ),
    ).toBe("view");
  });

  it("gives closed teamspaces read-only visibility to non-members", () => {
    expect(
      computePermission(
        withInput({ teamspace: { id: "t1", access: "closed", defaultRole: "editor" } }),
      ),
    ).toBe("view");
    expect(
      computePermission(
        withInput({
          teamspace: { id: "t1", access: "closed", defaultRole: "editor" },
          membershipRole: "editor",
        }),
      ),
    ).toBe("edit");
  });

  it("hides private teamspaces from non-members", () => {
    expect(
      computePermission(
        withInput({ teamspace: { id: "t1", access: "private", defaultRole: "editor" } }),
      ),
    ).toBe("none");
  });

  it("lets a page-level teamspace share override the teamspace default", () => {
    expect(
      computePermission(
        withInput({
          membershipRole: "editor",
          shares: [{ subjectType: "teamspace", subjectId: "t1", role: "comment" }],
        }),
      ),
    ).toBe("comment");
  });

  it("gives guests only what is shared with them, capped at edit", () => {
    expect(computePermission(withInput({ user: { id: "u1", role: "guest" } }))).toBe("none");
    expect(
      computePermission(
        withInput({
          user: { id: "u1", role: "guest" },
          shares: [{ subjectType: "user", subjectId: "u1", role: "comment" }],
        }),
      ),
    ).toBe("comment");
    expect(
      computePermission(
        withInput({
          user: { id: "u1", role: "guest" },
          shares: [{ subjectType: "user", subjectId: "u1", role: "full" }],
        }),
      ),
    ).toBe("edit");
    expect(
      computePermission(
        withInput({
          user: { id: "u1", role: "guest" },
          shares: [{ subjectType: "everyone", subjectId: "", role: "view" }],
        }),
      ),
    ).toBe("none");
    expect(
      computePermission(withInput({ user: { id: "u1", role: "guest" }, isPublished: true })),
    ).toBe("view");
  });

  it("keeps private pages to their creator", () => {
    const privatePage = {
      id: "p1",
      parentType: "workspace_private" as const,
      teamspaceId: null,
      createdBy: "u2",
    };
    expect(computePermission(withInput({ page: privatePage, teamspace: null }))).toBe("none");
    expect(
      computePermission(withInput({ page: { ...privatePage, createdBy: "u1" }, teamspace: null })),
    ).toBe("full");
  });

  it("keeps private pages from owners and admins unless they're shared with them", () => {
    const privatePage = {
      id: "p1",
      parentType: "workspace_private" as const,
      teamspaceId: null,
      createdBy: "u2",
    };
    const subPage = {
      id: "p2",
      parentType: "page" as const,
      teamspaceId: null,
      createdBy: "u2",
      privateRoot: { createdBy: "u2" },
    };
    for (const role of ["owner", "admin"] as const) {
      const user = { id: "u1", role };
      expect(computePermission(withInput({ user, page: privatePage, teamspace: null }))).toBe(
        "none",
      );
      expect(computePermission(withInput({ user, page: subPage, teamspace: null }))).toBe("none");
      expect(
        computePermission(
          withInput({
            user,
            page: privatePage,
            teamspace: null,
            shares: [{ subjectType: "user", subjectId: "u1", role: "comment" }],
          }),
        ),
      ).toBe("comment");
      expect(
        computePermission(
          withInput({ user, page: { ...privatePage, createdBy: "u1" }, teamspace: null }),
        ),
      ).toBe("full");
    }
  });

  it("keeps every page under a private root to the root's creator", () => {
    const subPage = {
      id: "p2",
      parentType: "page" as const,
      teamspaceId: null,
      createdBy: "u2",
      privateRoot: { createdBy: "u1" },
    };
    expect(computePermission(withInput({ page: subPage, teamspace: null }))).toBe("full");
    expect(
      computePermission(
        withInput({ page: { ...subPage, privateRoot: { createdBy: "u2" } }, teamspace: null }),
      ),
    ).toBe("none");
    expect(
      computePermission(
        withInput({
          page: { ...subPage, privateRoot: { createdBy: "u2" } },
          teamspace: null,
          shares: [{ subjectType: "user", subjectId: "u1", role: "edit" }],
        }),
      ),
    ).toBe("edit");
    expect(
      computePermission(
        withInput({
          user: { id: "u1", role: "guest" },
          page: { ...subPage, privateRoot: { createdBy: "u1" } },
          teamspace: null,
        }),
      ),
    ).toBe("none");
  });

  it("gives anonymous visitors view access to published pages only", () => {
    expect(computePermission(withInput({ user: null }))).toBe("none");
    expect(computePermission(withInput({ user: null, isPublished: true }))).toBe("view");
  });

  it("takes the highest of workspace-wide and teamspace access", () => {
    expect(
      computePermission(
        withInput({
          teamspace: { id: "t1", access: "open", defaultRole: "viewer" },
          shares: [{ subjectType: "everyone", subjectId: "", role: "edit" }],
        }),
      ),
    ).toBe("edit");
  });
});

describe("restricted pages", () => {
  const restricted = (
    role: "none" | "comment",
    extra: Partial<ComputeInput["shares"][number]> = {},
  ) => ({ subjectType: "restricted", subjectId: "", role, ...extra }) as const;
  const user = (id: string, role: "full" | "edit" | "comment" | "view", extra = {}) =>
    ({ subjectType: "user", subjectId: id, role, ...extra }) as const;

  it("hides a page from everyone not added, workspace owners and admins included", () => {
    const shares = [restricted("none"), user("u9", "full")];
    expect(computePermission(withInput({ shares }))).toBe("none");
    expect(computePermission(withInput({ shares, user: { id: "u1", role: "owner" } }))).toBe(
      "none",
    );
    expect(computePermission(withInput({ shares, user: { id: "u1", role: "admin" } }))).toBe(
      "none",
    );
    expect(computePermission(withInput({ shares, membershipRole: "owner" }))).toBe("none");
    expect(
      computePermission(
        withInput({
          shares: [...shares, { subjectType: "everyone", subjectId: "", role: "edit" }],
        }),
      ),
    ).toBe("none");
  });

  it("opens for the people added, at the role they were given", () => {
    const shares = [restricted("none"), user("u1", "comment")];
    expect(computePermission(withInput({ shares }))).toBe("comment");
    expect(computePermission(withInput({ shares, user: { id: "u1", role: "guest" } }))).toBe(
      "comment",
    );
  });

  it("still shows a published restricted page to everyone read-only", () => {
    expect(computePermission(withInput({ shares: [restricted("none")], isPublished: true }))).toBe(
      "view",
    );
  });

  it("caps everyone else at comment in the protect-edits mode", () => {
    const shares = [restricted("comment")];
    expect(computePermission(withInput({ shares }))).toBe("comment");
    expect(computePermission(withInput({ shares, user: { id: "u1", role: "owner" } }))).toBe(
      "comment",
    );
    expect(
      computePermission(
        withInput({ shares, teamspace: { id: "t1", access: "closed", defaultRole: "viewer" } }),
      ),
    ).toBe("view");
  });

  it("does not open a restricted child to someone invited to its parent", () => {
    // Restricted on the row (r1); u1 was shared on the database (d1) above it.
    const shares = [
      restricted("none", { inherited: false, sourcePageId: "r1" }),
      user("u1", "edit", { inherited: true, sourcePageId: "d1" }),
    ];
    expect(computePermission(withInput({ shares, ancestry: ["r1", "d1"] }))).toBe("none");
  });

  it("opens an inherited restriction for someone added at or below it", () => {
    // Restricted on p1; u1 was added on p2 (between p1 and this page, p3).
    const shares = [
      restricted("none", { inherited: true, sourcePageId: "p1" }),
      user("u1", "edit", { inherited: true, sourcePageId: "p2" }),
    ];
    expect(computePermission(withInput({ shares, ancestry: ["p3", "p2", "p1", "p0"] }))).toBe(
      "edit",
    );
    // …but not for someone added above it (p0).
    const above = [
      restricted("none", { inherited: true, sourcePageId: "p1" }),
      user("u1", "edit", { inherited: true, sourcePageId: "p0" }),
    ];
    expect(
      computePermission(withInput({ shares: above, ancestry: ["p3", "p2", "p1", "p0"] })),
    ).toBe("none");
    // Added on the restricted page itself and inherited together: no walk needed.
    const same = [
      restricted("none", { inherited: true, sourcePageId: "p1" }),
      user("u1", "view", { inherited: true, sourcePageId: "p1" }),
    ];
    expect(computePermission(withInput({ shares: same }))).toBe("view");
  });
});
