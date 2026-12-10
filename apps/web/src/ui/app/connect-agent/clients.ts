/**
 * The agents Connect your agent knows how to set up. Each one turns the server URL and a token
 * into what that agent wants: a command to run, or a block for its config file. Kept apart from
 * the dialog so the snippets can be tested without rendering anything.
 */

export type ClientId = "claude-code" | "claude-desktop" | "codex" | "cursor" | "grok";

export type Snippet = {
  /** What it is, shown above the code ("Run this in your terminal"). */
  label: string;
  /** The language, for the corner tag. */
  lang: "bash" | "json" | "toml";
  code: string;
  /** Where it goes, when it is a file. */
  file?: string;
};

export type AgentClient = {
  id: ClientId;
  name: string;
  tagline: string;
  /** Plain steps after the snippet. */
  after: string[];
  snippet: (url: string, token: string) => Snippet;
};

const q = (s: string) => JSON.stringify(s);

export const CLIENTS: AgentClient[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    tagline: "Terminal",
    after: ["Start a new Claude Code session.", "Type /mcp and check that easel says connected."],
    snippet: (url, token) => ({
      label: "Run this in your terminal",
      lang: "bash",
      code: `claude mcp add --transport http easel ${url} \\\n  --header ${q(`Authorization: Bearer ${token}`)}`,
    }),
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    tagline: "App",
    after: [
      "Save the file and quit Claude Desktop completely, then open it again.",
      "Easel shows up under the tools button in a new chat.",
    ],
    snippet: (url, token) => ({
      label: "Add this to your config (Settings → Developer → Edit Config)",
      lang: "json",
      file: "claude_desktop_config.json",
      code: JSON.stringify(
        {
          mcpServers: {
            easel: {
              command: "npx",
              args: ["-y", "mcp-remote", url, "--header", "Authorization:${EASEL_AUTH}"],
              env: { EASEL_AUTH: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
    }),
  },
  {
    id: "codex",
    name: "Codex",
    tagline: "CLI and IDE",
    after: ["Restart Codex.", "Run /mcp to see Easel's tools listed."],
    snippet: (url, token) => ({
      label: "Add this to your Codex config",
      lang: "toml",
      file: "~/.codex/config.toml",
      code: `[mcp_servers.easel]\nurl = ${q(url)}\nhttp_headers = { Authorization = ${q(`Bearer ${token}`)} }`,
    }),
  },
  {
    id: "cursor",
    name: "Cursor",
    tagline: "Editor",
    after: [
      "Open Settings → MCP and switch easel on.",
      "Ask the agent about a page to see it work.",
    ],
    snippet: (url, token) => ({
      label: "Add this to your MCP config",
      lang: "json",
      file: "~/.cursor/mcp.json",
      code: JSON.stringify(
        { mcpServers: { easel: { url, headers: { Authorization: `Bearer ${token}` } } } },
        null,
        2,
      ),
    }),
  },
  {
    id: "grok",
    name: "Grok",
    tagline: "xAI API",
    after: [
      "Add that tool to the tools list of your xAI API request.",
      "Grok can then call Easel's tools while it answers.",
    ],
    snippet: (url, token) => ({
      label: "Add this to the tools of your request",
      lang: "json",
      code: JSON.stringify(
        {
          type: "mcp",
          server_url: url,
          server_label: "easel",
          authorization: token,
        },
        null,
        2,
      ),
    }),
  },
];

/** The token's name in Settings → Developer, so a person can tell what it is for. */
export const tokenName = (client: AgentClient) => `${client.name} (MCP)`;

/** What the connection check says about a server that answered. */
export type CheckResult =
  | { ok: true; tools: number; server: string }
  | { ok: false; message: string };

/**
 * Talks to the endpoint the way an agent would: initialize, then list the tools. Done from the
 * page with the new token, so "connected" means the token and the URL really work.
 */
export async function checkConnection(
  url: string,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<CheckResult> {
  const call = async (body: unknown) => {
    const res = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let message = "";
      try {
        message = ((await res.json()) as { error?: { message?: string } }).error?.message ?? "";
      } catch {}
      throw new Error(message || `The server answered ${res.status}`);
    }
    return (await res.json()) as { result?: any };
  };
  try {
    const init = await call({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "easel-desktop-check", version: "1" },
      },
    });
    const list = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = Array.isArray(list.result?.tools) ? list.result.tools.length : 0;
    return { ok: true, tools, server: String(init.result?.serverInfo?.name ?? "Easel") };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not reach the server" };
  }
}
