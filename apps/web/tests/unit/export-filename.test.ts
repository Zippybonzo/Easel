import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type TestEnv,
  call,
  installTestEnv,
  seedPage,
  seedShare,
  seedTeamspace,
  seedUser,
} from "./support/harness";
import { setRequestHeaders } from "./support/next-headers";

vi.mock("next/headers", () => import("./support/next-headers"));

const exportRoute = await import("@app/api/pages/[pageId]/export/route");

let env: TestEnv;

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "ann", "owner");
  await seedTeamspace(env, "open", { access: "open", defaultRole: "viewer" });
  await seedPage(env, "doc", { teamspaceId: "open", title: "Plan\nfor\tMonday", createdBy: "ann" });
  await seedShare(env, "doc", "user", "ann", "full");
  setRequestHeaders({ "x-easel-test-user": "ann" });
});

describe("exporting a page whose title has control characters", () => {
  for (const format of ["markdown", "html"]) {
    it(`names the ${format} file without them`, async () => {
      const res = await call(exportRoute.GET, {
        path: `/?format=${format}`,
        params: { pageId: "doc" },
      });
      expect(res.status).toBe(200);
      const disposition = res.response.headers.get("content-disposition") ?? "";
      expect(disposition).toContain("Plan-for-Monday");
      expect(disposition).not.toMatch(/\p{Cc}/u);
    });
  }
});
