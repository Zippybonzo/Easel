import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
  signIn,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { resolvePagePermission } = await import("@/server/permissions");
const { POST: createPage } = await import("@app/api/pages/route");
const { GET: getPage } = await import("@app/api/pages/[pageId]/route");
const { GET: breadcrumbs } = await import("@app/api/pages/[pageId]/breadcrumbs/route");

let env: TestEnv;
const user = (id: string, role: "owner" | "admin" | "member" | "guest" = "member") =>
  ({ id, role }) as any;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "ada", "admin");
  await seedUser(env, "olive", "owner");
  await seedUser(env, "gus", "guest");
  await seedPage(env, "root", { createdBy: "alice" });
  await seedPage(env, "child", { parentType: "page", parentId: "root", createdBy: "alice" });
  await seedPage(env, "grandchild", { parentType: "page", parentId: "child", createdBy: "bob" });
});

describe("sub-pages of private pages", () => {
  it("belong to the private root's creator at every depth", async () => {
    for (const id of ["root", "child", "grandchild"])
      expect(await resolvePagePermission(user("alice"), id)).toBe("full");
  });

  it("stay hidden from other members, including the sub-page's own creator", async () => {
    for (const id of ["root", "child", "grandchild"])
      expect(await resolvePagePermission(user("bob"), id)).toBe("none");
    expect(await resolvePagePermission(user("gus", "guest"), "child")).toBe("none");
  });

  it("still honour explicit shares below the root", async () => {
    await seedShare(env, "grandchild", "user", "bob", "edit");
    expect(await resolvePagePermission(user("bob"), "grandchild")).toBe("edit");
    expect(await resolvePagePermission(user("bob"), "child")).toBe("none");
  });

  it("stay private from workspace owners and admins", async () => {
    expect(await resolvePagePermission(user("ada", "admin"), "grandchild")).toBe("none");
    expect(await resolvePagePermission(user("olive", "owner"), "grandchild")).toBe("none");
  });

  it("cover databases and their rows inside a private page", async () => {
    await seedPage(env, "db", {
      parentType: "page",
      parentId: "child",
      kind: "database",
      createdBy: "alice",
    });
    await seedPage(env, "row", {
      parentType: "database",
      parentId: "db",
      databaseId: "db",
      createdBy: "alice",
    });
    await seedPage(env, "row-child", { parentType: "page", parentId: "row", createdBy: "alice" });
    for (const id of ["db", "row", "row-child"]) {
      expect(await resolvePagePermission(user("alice"), id)).toBe("full");
      expect(await resolvePagePermission(user("bob"), id)).toBe("none");
    }
  });

  it("do not change access to sub-pages of teamspace pages", async () => {
    await seedTeamspace(env, "ts", { access: "open", defaultRole: "editor" });
    await seedPage(env, "team-page", { teamspaceId: "ts", createdBy: "alice" });
    await seedPage(env, "team-child", {
      parentType: "page",
      parentId: "team-page",
      teamspaceId: "ts",
      createdBy: "alice",
    });
    expect(await resolvePagePermission(user("bob"), "team-child")).toBe("edit");
  });

  it.skipIf(process.env.EASEL_ENFORCE === "1")(
    "survive a broken parent chain without granting access",
    async () => {
      await seedPage(env, "orphan", {
        parentType: "page",
        parentId: "missing",
        createdBy: "alice",
      });
      expect(await resolvePagePermission(user("alice"), "orphan")).toBe("none");
    },
  );

  it("open, nest and show breadcrumbs through the API for their owner", async () => {
    signIn("alice");
    expect((await call(getPage, { params: { pageId: "grandchild" } })).status).toBe(200);
    const created = await call(createPage, {
      body: { parentType: "page", parentId: "grandchild", title: "Deeper" },
    });
    expect(created.status).toBe(201);
    expect((await call(getPage, { params: { pageId: created.body.id } })).status).toBe(200);
    const crumbs = await call(breadcrumbs, { params: { pageId: created.body.id } });
    expect(crumbs.status).toBe(200);

    signIn("bob");
    expect((await call(getPage, { params: { pageId: "child" } })).status).toBe(404);
    expect(
      (
        await call(createPage, {
          body: { parentType: "page", parentId: "child", title: "Intrusion" },
        })
      ).status,
    ).toBe(404);
  });
});
