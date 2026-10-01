import { beforeEach, describe, expect, it } from "vitest";
import { type TestEnv, installTestEnv } from "./support/harness";

const { isTrustedOrigin, publicOrigin } = await import("@/server/auth/origin");

let env: TestEnv;

describe("isTrustedOrigin", () => {
  beforeEach(() => {
    env = installTestEnv();
    (env as any).APP_URL = "https://easel.example.com";
  });

  it("accepts the configured app origin", () => {
    expect(isTrustedOrigin("https://easel.example.com", "easel.example.com")).toBe(true);
  });

  it("accepts a same-origin request on another hostname such as workers.dev", () => {
    expect(isTrustedOrigin("https://easel.someone.workers.dev", "easel.someone.workers.dev")).toBe(
      true,
    );
  });

  it("rejects a cross-site origin", () => {
    expect(isTrustedOrigin("https://evil.example", "easel.someone.workers.dev")).toBe(false);
    expect(isTrustedOrigin("https://localhost.evil.example", "easel.example.com")).toBe(false);
  });

  it("allows local development ports only when the request is local too", () => {
    expect(isTrustedOrigin("http://localhost:3000", "localhost:8787")).toBe(true);
    expect(isTrustedOrigin("http://localhost:3000", "easel.example.com")).toBe(false);
  });

  it("rejects garbage", () => {
    expect(isTrustedOrigin("null", "easel.example.com")).toBe(false);
  });
});

describe("publicOrigin", () => {
  it("uses the Host header the browser sent", () => {
    const request = new Request("http://internal/auth/discord", {
      headers: { host: "easel.someone.workers.dev" },
    });
    expect(publicOrigin(request)).toBe("http://easel.someone.workers.dev");
  });
});
