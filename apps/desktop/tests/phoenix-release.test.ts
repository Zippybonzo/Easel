import { describe, expect, it } from "vitest";
import { phoenixBuild, phoenixPlace, phoenixTarget } from "../src/main/phoenix-release";

const server = "https://easel.example";
const file = { url: "/desktop/phoenix/a.zip", sha256: "a".repeat(64), size: 1000 };
const feed = (over: object = {}) => ({ version: "0.2.0", files: { mac: { ...file, ...over } } });

describe("phoenixTarget", () => {
  it("knows which computers there are builds for", () => {
    expect(phoenixTarget("darwin", "arm64")).toBe("mac");
    expect(phoenixTarget("win32", "arm64")).toBe("win-x64");
    expect(phoenixTarget("linux", "x64")).toBe("linux-x64");
    expect(phoenixTarget("linux", "arm64")).toBeNull();
    expect(phoenixTarget("freebsd", "x64")).toBeNull();
  });
});

describe("phoenixBuild", () => {
  it("reads the build for this computer", () => {
    expect(phoenixBuild(feed(), "mac", server)).toEqual({
      ...file,
      version: "0.2.0",
      url: `${server}/desktop/phoenix/a.zip`,
    });
    expect(phoenixBuild(feed(), "linux-x64", server)).toBeNull();
  });

  it("takes nothing it can't check, or that is somewhere else", () => {
    for (const bad of [
      { url: "https://evil.example/a.zip" },
      { url: "//evil.example/a.zip" },
      { sha256: "abc" },
      { sha256: undefined },
      { size: 0 },
      { size: 1e12 },
    ])
      expect(phoenixBuild(feed(bad), "mac", server)).toBeNull();
    for (const bad of [null, "no", {}, { ...feed(), version: "latest" }])
      expect(phoenixBuild(bad, "mac", server)).toBeNull();
  });
});

describe("phoenixPlace", () => {
  it("keeps the program inside what gets swapped", () => {
    const folders = { home: "/home/a", applications: "/Applications" };
    for (const target of ["mac", "win-x64", "linux-x64"] as const) {
      const { root, program } = phoenixPlace(target, folders);
      expect(program.startsWith(root)).toBe(true);
    }
  });
});
