import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TestEnv, installTestEnv } from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));
const { McpClient, McpError, contentToText, validateMcpUrl } = await import(
  "@/server/ai/mcp/client"
);

let env: TestEnv;
type Req = { url: string; headers: Headers; body: any };
let seen: Req[] = [];

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
const sse = (...events: unknown[]) =>
  new Response(events.map((e) => `event: message\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });

function server(handler: (req: Req) => Response | Promise<Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const req = {
        url,
        headers: new Headers(init.headers),
        body: init.body ? JSON.parse(String(init.body)) : null,
      };
      seen.push(req);
      if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return handler(req);
    }),
  );
}

const standard = (req: Req): Response => {
  const { method, id } = req.body;
  if (method === "initialize")
    return json(
      {
        jsonrpc: "2.0",
        id,
        result: { protocolVersion: "2025-06-18", serverInfo: { name: "Fake" }, capabilities: {} },
      },
      { headers: { "mcp-session-id": "sess-1" } },
    );
  if (method === "notifications/initialized") return new Response(null, { status: 202 });
  if (method === "tools/list")
    return json({
      jsonrpc: "2.0",
      id,
      result: {
        tools: [
          {
            name: "list_issues",
            description: "List",
            inputSchema: { type: "object", properties: {} },
            annotations: { readOnlyHint: true },
          },
          {
            name: "create_issue",
            description: "Create",
            inputSchema: { type: "object", properties: { title: { type: "string" } } },
          },
          { description: "no name" },
        ],
      },
    });
  if (method === "tools/call")
    return json({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: `called ${req.body.params.name}` }] },
    });
  return json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
};

beforeEach(() => {
  env = installTestEnv();
  seen = [];
});
afterEach(() => vi.unstubAllGlobals());

const client = (over: Record<string, unknown> = {}) =>
  new McpClient({
    url: "http://localhost:9999/mcp",
    headers: { Authorization: "Bearer tok" },
    ...over,
  });

describe("MCP client", () => {
  it("does the handshake, lists tools (read-only from annotations) and carries the session id", async () => {
    server(standard);
    const c = client();
    const tools = await c.listTools();
    expect(tools.map((t) => [t.name, t.readOnly])).toEqual([
      ["list_issues", true],
      ["create_issue", false],
    ]);
    expect(seen.map((r) => r.body.method)).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
    ]);
    expect(seen[0]?.headers.get("mcp-session-id")).toBeNull();
    expect(seen[2]?.headers.get("mcp-session-id")).toBe("sess-1");
    expect(seen[2]?.headers.get("mcp-protocol-version")).toBe("2025-06-18");
    expect(seen.every((r) => r.headers.get("authorization") === "Bearer tok")).toBe(true);
    expect(seen[0]?.headers.get("accept")).toContain("text/event-stream");
    expect(c.sessionId).toBe("sess-1");
  });

  it("calls a tool and reuses a session id without initialising again", async () => {
    server(standard);
    const c = client({ sessionId: "sess-9" });
    const result = await c.callTool("create_issue", { title: "x" });
    expect(contentToText(result.content, 1000)).toBe("called create_issue");
    expect(seen.map((r) => r.body.method)).toEqual(["tools/call"]);
    expect(seen[0]?.headers.get("mcp-session-id")).toBe("sess-9");
  });

  it("reads an event-stream response, skipping notifications that come first", async () => {
    server((req) => {
      if (req.body.method !== "tools/call") return standard(req);
      return sse(
        { jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1 } },
        {
          jsonrpc: "2.0",
          id: req.body.id,
          result: { content: [{ type: "text", text: "from sse" }], isError: false },
        },
      );
    });
    const result = await client().callTool("t", {});
    expect(contentToText(result.content, 100)).toBe("from sse");
  });

  it("turns a JSON-RPC error and an isError result into something readable", async () => {
    server((req) =>
      req.body.method === "tools/call"
        ? json({ jsonrpc: "2.0", id: req.body.id, error: { code: -1, message: "Bad arguments" } })
        : standard(req),
    );
    await expect(client().callTool("t", {})).rejects.toMatchObject({
      kind: "rpc",
      message: "Bad arguments",
    });
    server((req) =>
      req.body.method === "tools/call"
        ? json({
            jsonrpc: "2.0",
            id: req.body.id,
            result: { content: [{ type: "text", text: "nope" }], isError: true },
          })
        : standard(req),
    );
    expect((await client().callTool("t", {})).isError).toBe(true);
  });

  it("explains 401, 403 and other HTTP failures", async () => {
    server(() => new Response("no", { status: 401 }));
    await expect(client().listTools()).rejects.toMatchObject({ kind: "unauthorized", status: 401 });
    server(() => new Response("no", { status: 403 }));
    await expect(client().listTools()).rejects.toMatchObject({ kind: "unauthorized", status: 403 });
    server(() => new Response("oops", { status: 500 }));
    await expect(client().listTools()).rejects.toMatchObject({ kind: "http", status: 500 });
  });

  it("times out a server that never answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) =>
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            ),
          ),
      ),
    );
    await expect(client({ timeoutMs: 40 }).listTools()).rejects.toMatchObject({ kind: "timeout" });
  });

  it("times out a body that stalls partway", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: RequestInit) => {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("data: {"));
            init.signal?.addEventListener("abort", () =>
              controller.error(new DOMException("aborted", "AbortError")),
            );
          },
        });
        return new Response(stream, { headers: { "content-type": "text/event-stream" } });
      }),
    );
    await expect(client({ timeoutMs: 40 }).listTools()).rejects.toMatchObject({ kind: "timeout" });
  });

  it("refuses responses over the size cap, JSON or stream", async () => {
    server(() => json({ jsonrpc: "2.0", id: 1, result: { pad: "x".repeat(5000) } }));
    await expect(client({ maxBytes: 1000 }).listTools()).rejects.toMatchObject({
      kind: "too_large",
    });
    server(
      () =>
        new Response(`data: ${"x".repeat(5000)}\n\n`, {
          headers: { "content-type": "text/event-stream" },
        }),
    );
    await expect(client({ maxBytes: 1000 }).listTools()).rejects.toMatchObject({
      kind: "too_large",
    });
  });

  it("caps what a tool result may hand the model", () => {
    const text = contentToText(
      [
        { type: "text", text: "y".repeat(500) },
        { type: "image", data: "…" },
      ],
      100,
    );
    expect(text.length).toBeLessThan(260);
    expect(text).toContain("Cut off");
    expect(contentToText([{ type: "image" }], 100)).toContain("image content not shown");
  });

  it("does not follow a redirect to another origin with the credential", async () => {
    let calls = 0;
    server((req) => {
      calls++;
      if (req.url.startsWith("http://localhost:9999"))
        return new Response(null, {
          status: 307,
          headers: { location: "http://127.0.0.1:8888/mcp" },
        });
      expect(req.headers.get("authorization")).toBeNull();
      return standard(req);
    });
    await client().listTools();
    expect(calls).toBeGreaterThan(1);
  });
});

describe("addresses", () => {
  beforeEach(() => {
    (env as unknown as Record<string, string>).E2E_TEST_MODE = "0";
  });
  it("refuses private, local and non-https addresses outside test mode", () => {
    for (const bad of [
      "https://localhost/mcp",
      "https://127.0.0.1/mcp",
      "https://10.1.2.3/mcp",
      "https://192.168.0.5/mcp",
      "https://169.254.169.254/latest",
      "https://[::1]/mcp",
      "https://metadata.google.internal/",
      "https://service.internal/mcp",
      "http://example.com/mcp",
      "ftp://example.com/mcp",
      "https://user:pass@example.com/mcp",
      "not a url",
    ])
      expect(() => validateMcpUrl(bad), bad).toThrow();
    expect(validateMcpUrl("https://mcp.example.com/mcp").hostname).toBe("mcp.example.com");
  });

  it("refuses a redirect into a private address", async () => {
    server(
      () => new Response(null, { status: 307, headers: { location: "https://169.254.169.254/" } }),
    );
    await expect(
      new McpClient({ url: "https://mcp.example.com/mcp" }).listTools(),
    ).rejects.toThrow();
    expect(seen).toHaveLength(1);
  });
});

void McpError;
