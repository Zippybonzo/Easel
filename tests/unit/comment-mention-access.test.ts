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

const { cantOpenNote, namesList } = await import("@/ui/comments/mention-access");
const commentsRoute = await import("@app/api/pages/[pageId]/comments/route");

let env: TestEnv;

const mention = (id: string) => ({ type: "mention", props: { kind: "user", id, label: id } });
const post = (pageId: string, ...mentioned: string[]) =>
  call(commentsRoute.POST, {
    params: { pageId },
    body: { body: [{ type: "text", text: "see this " }, ...mentioned.map(mention)] },
  });

beforeEach(async () => {
  env = installTestEnv();
  await seedUser(env, "alice");
  await seedUser(env, "bob");
  await seedUser(env, "kit");
  await seedTeamspace(env, "ts-open");
  await seedPage(env, "secret", { createdBy: "alice", title: "Private notes" });
  await seedPage(env, "team-page", { teamspaceId: "ts-open", createdBy: "alice" });
});

describe("mentioning someone who can't open the page", () => {
  it("tells the author who wasn't notified, and whether they can share", async () => {
    await seedShare(env, "secret", "user", "bob", "comment");
    signIn("alice");
    const res = await post("secret", "bob", "kit");
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ cantOpen: ["kit"], canShare: true });

    signIn("bob");
    expect((await post("secret", "kit")).body).toMatchObject({
      cantOpen: ["kit"],
      canShare: false,
    });
  });

  it("says nothing when everyone mentioned can open it", async () => {
    signIn("alice");
    expect((await post("team-page", "bob", "kit", "alice")).body.cantOpen).toEqual([]);
  });
});

describe("the note", () => {
  it("names the people plainly", () => {
    expect(cantOpenNote([])).toBeNull();
    expect(cantOpenNote(["Kit"])).toBe("Kit can't open this page, so they weren't notified");
    expect(namesList(["Kit", "Nova"])).toBe("Kit and Nova");
    expect(namesList(["Kit", "Nova", "Ada", "Bo"])).toBe("Kit, Nova and 2 more");
  });
});
