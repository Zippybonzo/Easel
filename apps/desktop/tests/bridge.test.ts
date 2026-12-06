import { desktopBridgeVersion } from "@easel/desktop-bridge";
import { describe, expect, it } from "vitest";

describe("desktopBridgeVersion", () => {
  it("reads the bridge version Desktop puts in its user agent", () => {
    expect(
      desktopBridgeVersion(
        "Mozilla/5.0 (Macintosh) Chrome/140.0 Safari/537.36 EaselDesktop/0.1.0 EaselBridge/2",
      ),
    ).toBe(2);
  });

  it("is 0 for browsers and for apps from before the shared sidebar", () => {
    expect(desktopBridgeVersion("Mozilla/5.0 Chrome/140.0 Safari/537.36")).toBe(0);
    expect(desktopBridgeVersion("Mozilla/5.0 Chrome/140.0 EaselDesktop/0.1.0")).toBe(0);
    expect(desktopBridgeVersion(null)).toBe(0);
  });
});
