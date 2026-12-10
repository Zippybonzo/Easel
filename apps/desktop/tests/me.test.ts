import { describe, expect, it } from "vitest";
import { userFromMe } from "../src/main/me";
import { workspaceOfPath } from "../src/main/urls";

describe("userFromMe", () => {
  it("keeps who it is and the workspaces that can be opened", () => {
    const user = userFromMe({
      user: { name: "Ada", avatarUrl: "/api/files/av", email: "ada@example.com" },
      workspaces: [
        {
          slug: "acme",
          name: "Acme",
          iconFileId: "f1",
          guildIcon: null,
          status: "active",
          membershipStatus: "active",
        },
        { slug: "paused", name: "Paused", status: "active", membershipStatus: "paused" },
        { slug: "gone", name: "Gone", status: "suspended", membershipStatus: "active" },
        {
          slug: "discord",
          name: "Guild",
          iconFileId: null,
          guildIcon: "https://cdn.discordapp.com/x.png",
        },
        { name: "No slug" },
        null,
      ],
    });
    expect(user).toEqual({
      name: "Ada",
      avatarUrl: "/api/files/av",
      email: "ada@example.com",
      workspaces: [
        { slug: "acme", name: "Acme", iconFileId: "f1", guildIcon: null },
        {
          slug: "discord",
          name: "Guild",
          iconFileId: null,
          guildIcon: "https://cdn.discordapp.com/x.png",
        },
      ],
    });
  });

  it("copes with a server too old to list workspaces", () => {
    expect(userFromMe({ user: { name: "Ada" } })).toEqual({
      name: "Ada",
      avatarUrl: null,
      email: null,
      workspaces: [],
    });
  });
});

describe("workspaceOfPath", () => {
  it("reads the workspace out of a /w/ path", () => {
    expect(workspaceOfPath("/w/acme")).toBe("acme");
    expect(workspaceOfPath("/w/acme/inbox?x=1")).toBe("acme");
    expect(workspaceOfPath("/w/caf%C3%A9")).toBe("café");
  });

  it("is null for anything else", () => {
    expect(workspaceOfPath("/01HZX")).toBeNull();
    expect(workspaceOfPath("/w/")).toBeNull();
    expect(workspaceOfPath("/w/%E0%A4%A")).toBeNull();
  });
});
