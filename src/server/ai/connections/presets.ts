/**
 * The guided setups for connected tools. Plain data, so the browser can draw the setup flow
 * from the same list the server validates against.
 *
 * Be honest about auth. Easel connects with a pasted credential sent as a header; it does not
 * run a browser OAuth sign-in. Facts here were checked against each provider's public docs:
 *   - "token":  the provider documents sending a token as `Authorization: Bearer`.
 *   - "maybe":  works only when the provider or an admin has enabled token access.
 *   - "own_url": the hosted server is OAuth-only, so the person brings an MCP address that
 *                takes a token (their own bridge, or a server they host).
 */

export type ConnectionPresetId =
  | "github"
  | "linear"
  | "atlassian"
  | "slack"
  | "google_drive"
  | "notion"
  | "sentry"
  | "custom_mcp"
  | "http_tool";

export type ConnectionPreset = {
  id: ConnectionPresetId;
  name: string;
  kind: "mcp" | "http";
  /** What the agent can do with it, in one line. */
  blurb: string;
  /** The server address, when it is the same for everyone. */
  url: string | null;
  support: "token" | "maybe" | "own_url";
  /** One honest sentence about how sign-in works. */
  auth: string;
  steps: string[];
  docsUrl: string;
  /** What to call the field the credential goes in. */
  tokenLabel: string;
};

export const CONNECTION_PRESETS: ConnectionPreset[] = [
  {
    id: "github",
    name: "GitHub",
    kind: "mcp",
    blurb: "Read and update issues, pull requests and code.",
    url: "https://api.githubcopilot.com/mcp/",
    support: "token",
    auth: "Uses a personal access token you create on GitHub.",
    steps: [
      "On GitHub, open Settings, Developer settings, Personal access tokens, Fine-grained tokens.",
      "Create a token. Choose the repositories the agent may use.",
      "Give it only what the agent needs: for example Contents (read), Issues (read and write), Pull requests (read and write).",
      "Copy the token and paste it below.",
    ],
    docsUrl: "https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md",
    tokenLabel: "Personal access token",
  },
  {
    id: "linear",
    name: "Linear",
    kind: "mcp",
    blurb: "Find, create and update issues and projects.",
    url: "https://mcp.linear.app/mcp",
    support: "token",
    auth: "Linear accepts an API key sent as a bearer token.",
    steps: [
      "In Linear, open Settings, Account, Security & access.",
      "Under Personal API keys, create a key.",
      "Copy it and paste it below. The key acts as you, so keep it to agents you trust.",
    ],
    docsUrl: "https://linear.app/docs/mcp",
    tokenLabel: "API key",
  },
  {
    id: "atlassian",
    name: "Jira and Confluence",
    kind: "mcp",
    blurb: "Search and update Jira issues and Confluence pages.",
    url: "https://mcp.atlassian.com/v2/mcp",
    support: "maybe",
    auth: "Atlassian signs people in with OAuth. Token access only works if your Atlassian admin has turned it on.",
    steps: [
      "Ask an Atlassian organization admin to enable API token authentication for the Rovo MCP server.",
      "Create a service account and an API key with the scopes the agent needs.",
      "Paste the service account key below. If your admin has not enabled this, use your own MCP address instead.",
    ],
    docsUrl:
      "https://support.atlassian.com/atlassian-rovo-mcp-server/docs/configuring-authentication-via-api-token/",
    tokenLabel: "Service account API key",
  },
  {
    id: "slack",
    name: "Slack",
    kind: "mcp",
    blurb: "Search channels and send messages.",
    url: "https://mcp.slack.com/mcp",
    support: "own_url",
    auth: "Slack’s server only signs in with OAuth through a registered Slack app, which Easel can’t do yet. Bring an MCP address that takes a token.",
    steps: [
      "Run a Slack MCP server you control (or use a service you trust) that accepts a bearer token.",
      "Paste its address and the token below.",
    ],
    docsUrl: "https://docs.slack.dev/ai/slack-mcp-server/",
    tokenLabel: "Token",
  },
  {
    id: "google_drive",
    name: "Google Drive",
    kind: "mcp",
    blurb: "Search and read files in Drive.",
    url: null,
    support: "own_url",
    auth: "Google doesn’t offer a Drive server that takes a pasted token. Bring an MCP address for one you host.",
    steps: [
      "Host a Drive MCP server that uses a Google service account, and share the folders it should see with that account.",
      "Paste its address and the token it expects below.",
    ],
    docsUrl: "https://developers.google.com/drive/api/guides/about-sdk",
    tokenLabel: "Token",
  },
  {
    id: "notion",
    name: "Notion",
    kind: "mcp",
    blurb: "Search and read pages in a Notion workspace.",
    url: null,
    support: "own_url",
    auth: "Notion’s hosted server uses OAuth. Notion’s open-source server can run over HTTP with a token you create.",
    steps: [
      "In Notion, create an internal integration and share the pages it should reach with it.",
      "Run Notion’s open-source MCP server over HTTP and note its address and auth token.",
      "Paste the address and token below.",
    ],
    docsUrl: "https://developers.notion.com/docs/mcp",
    tokenLabel: "Token",
  },
  {
    id: "sentry",
    name: "Sentry",
    kind: "mcp",
    blurb: "Look up errors and issues.",
    url: "https://mcp.sentry.dev/mcp",
    support: "own_url",
    auth: "Sentry’s hosted server uses OAuth. Bring an MCP address that takes a token, such as a server you run with a Sentry auth token.",
    steps: [
      "Create a Sentry user auth token with read access to organizations, projects and events.",
      "Run Sentry’s MCP server with that token, or use a service you trust that does.",
      "Paste its address and its token below.",
    ],
    docsUrl: "https://mcp.sentry.dev/",
    tokenLabel: "Token",
  },
  {
    id: "custom_mcp",
    name: "Custom MCP server",
    kind: "mcp",
    blurb: "Any remote MCP server that speaks Streamable HTTP.",
    url: null,
    support: "token",
    auth: "Sent as a bearer token unless you choose another header.",
    steps: [
      "Get the server’s address (it usually ends in /mcp) and a token from its provider.",
      "Paste both below, then test the connection.",
    ],
    docsUrl: "https://modelcontextprotocol.io/docs/learn/architecture",
    tokenLabel: "Token (optional)",
  },
  {
    id: "http_tool",
    name: "HTTP tool",
    kind: "http",
    blurb: "Your own code as a tool: one https endpoint you define.",
    url: null,
    support: "token",
    auth: "Easel calls your endpoint with the arguments as JSON. The code runs on infrastructure you own, for example your own Cloudflare Worker, not on Easel.",
    steps: [
      "Deploy an endpoint that accepts the JSON you describe (a Cloudflare Worker is a good fit).",
      "Name the tool, describe what it does and what it takes.",
      "Add a secret if the endpoint checks one, and test it.",
    ],
    docsUrl: "https://developers.cloudflare.com/workers/get-started/guide/",
    tokenLabel: "Secret (optional)",
  },
];

export const presetById = (id: string | null | undefined): ConnectionPreset | null =>
  CONNECTION_PRESETS.find((p) => p.id === id) ?? null;
