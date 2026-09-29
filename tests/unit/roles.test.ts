import { beforeEach, describe, expect, it } from "vitest";
import { type TestEnv, installTestEnv } from "./support/harness";

const { resolveWorkspaceRole } = await import("@/server/auth/roles");

let env: TestEnv;

async function map(discordRoleId: string, workspaceRole: string) {
  await env.DB.prepare(
    "INSERT INTO discord_role_mappings (discord_role_id, workspace_role, created_at, updated_at) VALUES (?, ?, '2026', '2026')",
  )
    .bind(discordRoleId, workspaceRole)
    .run();
}

beforeEach(async () => {
  env = installTestEnv();
  await map("r-admin", "admin");
  await map("r-member", "member");
  await map("r-guest", "guest");
});

describe("resolveWorkspaceRole", () => {
  it("uses the fallback when the member has no Discord roles", async () => {
    expect(await resolveWorkspaceRole([], "admin")).toBe("admin");
    expect(await resolveWorkspaceRole([])).toBe("member");
  });

  it("uses the fallback when none of their roles are mapped", async () => {
    expect(await resolveWorkspaceRole(["r-unmapped"], "guest")).toBe("guest");
    expect(await resolveWorkspaceRole(["r-unmapped"], "admin")).toBe("admin");
  });

  it("takes the highest mapped role", async () => {
    expect(await resolveWorkspaceRole(["r-guest", "r-admin", "r-member"], "member")).toBe("admin");
  });

  it("lets a mapped role sit below the fallback so guest mappings and demotions apply", async () => {
    expect(await resolveWorkspaceRole(["r-guest"], "member")).toBe("guest");
    expect(await resolveWorkspaceRole(["r-member"], "admin")).toBe("member");
  });
});
