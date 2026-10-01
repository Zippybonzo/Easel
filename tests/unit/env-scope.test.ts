import { describe, expect, it } from "vitest";

const { env, runWithEnv } = await import("@/server/cf");

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("runWithEnv", () => {
  it("keeps each concurrent handler on its own env", async () => {
    const a = { APP_URL: "https://a.example" } as any;
    const b = { APP_URL: "https://b.example" } as any;
    const seen = await Promise.all([
      runWithEnv(a, null, async () => {
        await tick();
        const first = env().APP_URL;
        await tick();
        return [first, env().APP_URL];
      }),
      runWithEnv(b, null, async () => {
        const first = env().APP_URL;
        await tick();
        await tick();
        return [first, env().APP_URL];
      }),
    ]);
    expect(seen).toEqual([
      ["https://a.example", "https://a.example"],
      ["https://b.example", "https://b.example"],
    ]);
  });
});
