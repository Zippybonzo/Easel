import { describe, expect, it } from "vitest";
import { unsignedMacFrom, updateMode } from "../src/main/update-mode";

const packaged = { isPackaged: true, platform: "linux", unsignedMac: false, env: {} } as const;

describe("updateMode", () => {
  it("is off outside the installed app", () => {
    expect(updateMode({ ...packaged, isPackaged: false })).toBe("off");
  });

  it("is off when EASEL_DISABLE_UPDATES=1, and only then", () => {
    expect(updateMode({ ...packaged, env: { EASEL_DISABLE_UPDATES: "1" } })).toBe("off");
    expect(updateMode({ ...packaged, env: { EASEL_DISABLE_UPDATES: "0" } })).toBe("install");
  });

  it("installs on Windows and Linux", () => {
    expect(updateMode({ ...packaged, platform: "win32" })).toBe("install");
    expect(updateMode({ ...packaged, platform: "linux" })).toBe("install");
  });

  it("installs on a signed Mac, and only notifies on an unsigned one", () => {
    expect(updateMode({ ...packaged, platform: "darwin" })).toBe("install");
    expect(updateMode({ ...packaged, platform: "darwin", unsignedMac: true })).toBe("notify");
  });
});

describe("unsignedMacFrom", () => {
  it("reads the flag from the packaged package.json, boolean or string", () => {
    expect(unsignedMacFrom({ easelUnsignedMac: true })).toBe(true);
    expect(unsignedMacFrom({ easelUnsignedMac: "true" })).toBe(true);
    expect(unsignedMacFrom({ name: "@easel/desktop" })).toBe(false);
    expect(unsignedMacFrom(null)).toBe(false);
  });
});
