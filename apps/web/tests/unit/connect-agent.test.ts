import { CLIENTS, checkConnection } from "@/ui/app/connect-agent/clients";
import { describe, expect, it } from "vitest";

describe("connect your agent", () => {
  it("builds valid config for every agent", () => {
    for (const c of CLIENTS) {
      const s = c.snippet("https://e.example/api/mcp", "easel_abc");
      expect(s.code).toContain("https://e.example/api/mcp");
      expect(s.code).toContain("easel_abc");
      if (s.lang === "json") expect(() => JSON.parse(s.code)).not.toThrow();
    }
  });

  it("reports the tool count of a working server", async () => {
    const fetcher = (async (_u: unknown, init: RequestInit) => {
      const m = JSON.parse(String(init.body)).method;
      const result =
        m === "initialize" ? { serverInfo: { name: "Easel" } } : { tools: [{}, {}, {}] };
      return new Response(JSON.stringify({ result }));
    }) as typeof fetch;
    expect(await checkConnection("u", "t", fetcher)).toEqual({
      ok: true,
      tools: 3,
      server: "Easel",
    });
  });

  it("surfaces the server's own error", async () => {
    const fetcher = (async () =>
      new Response(JSON.stringify({ error: { message: "The agent API is turned off" } }), {
        status: 403,
      })) as typeof fetch;
    expect(await checkConnection("u", "t", fetcher)).toEqual({
      ok: false,
      message: "The agent API is turned off",
    });
  });
});
