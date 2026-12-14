/**
 * Types shared by the server and the client for everything AI. Nothing here imports server
 * code, so any component can use it.
 *
 * The shape of control, top to bottom:
 *   platform admin  → AiGrant            (is AI on for this workspace, which models, what budget)
 *   workspace admin → WorkspaceAiSettings (how the workspace uses what it was granted)
 *   person          → AiClientState       (what this person can do right now)
 */

/** Product areas a workspace admin can switch on and off. */
export const AI_FEATURES = [
  "agent",
  "customAgents",
  "writing",
  "blocks",
  "images",
  "autofill",
  "qa",
  "research",
  "connectors",
  "api",
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export const AI_FEATURE_LABELS: Record<AiFeature, { label: string; hint: string }> = {
  agent: {
    label: "Easel Agent",
    hint: "A personal agent that searches, writes and edits pages and databases for you.",
  },
  customAgents: {
    label: "Custom agents",
    hint: "Shareable agents that run on a schedule, a trigger, or when someone asks.",
  },
  writing: {
    label: "Writing tools",
    hint: "Improve, reformat, translate and draft inside any page; summarise page history and comment threads; write Grafana chart queries.",
  },
  blocks: {
    label: "AI blocks",
    hint: "Blocks that hold a prompt and refresh their content on demand.",
  },
  images: { label: "Image generation", hint: "Create and edit images from a description." },
  autofill: {
    label: "Database autofill",
    hint: "AI properties that fill in each row, plus formula help, view filters from a description, and new databases from a sentence.",
  },
  qa: { label: "Ask in search", hint: "Answers with citations from pages people can already see." },
  research: { label: "Research mode", hint: "Longer, multi-step reports with sources." },
  connectors: {
    label: "Connected tools",
    hint: "Let agents use MCP servers and web search alongside the workspace.",
  },
  api: {
    label: "Agent API and MCP",
    hint: "Run agents from your own code and let other AI tools read and write Easel.",
  },
};

/** What a single AI call is billed under. Finer than features so the usage view can say more. */
export const AI_USAGE_KINDS = [
  "agent",
  "custom_agent",
  "writing",
  "block",
  "image",
  "autofill",
  "qa",
  "research",
  "helper",
  "chat_bot",
  "api",
] as const;
export type AiUsageKind = (typeof AI_USAGE_KINDS)[number];

export const AI_USAGE_KIND_LABELS: Record<AiUsageKind, string> = {
  agent: "Easel Agent",
  custom_agent: "Custom agents",
  writing: "Writing tools",
  block: "AI blocks",
  image: "Images",
  autofill: "Autofill",
  qa: "Ask in search",
  research: "Research",
  helper: "Helpers",
  chat_bot: "Chat automations",
  api: "API",
};

/**
 * A model as Easel remembers it: enough to draw a picker and estimate a price without loading
 * the OpenRouter catalog. Prices are US dollars per million tokens, except `imagePrice`, which
 * is the estimated price of one generated image (null for models that make no images).
 */
export type AiModelRef = {
  id: string;
  name: string;
  /** "anthropic", "google", … the part of the id before the slash. */
  provider: string;
  providerName: string;
  contextLength: number;
  maxOutput: number | null;
  promptPrice: number;
  completionPrice: number;
  imagePrice: number | null;
  free: boolean;
  /** Can call tools, which every agent needs. */
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
  structured: boolean;
  /** Produces images. */
  imageOut: boolean;
  /**
   * Image models: the aspect ratios the image endpoint takes for it ([] when it takes none), and
   * whether it takes pictures in to edit or follow. Unset in snapshots saved before these were
   * read (the daily refresh fills them in), which is read as "unknown, try and see".
   */
  imageRatios?: string[];
  imageReferences?: boolean;
  /**
   * Image models: whether any provider serves it with Zero Data Retention, which a workspace with
   * zero retention on needs (without it, OpenRouter finds nowhere to send the request). Unset when
   * unknown (older snapshots, or the list couldn't be read): such a model is still offered.
   */
  imageZdr?: boolean;
};

/** A catalog entry: a ref plus what only the browser in the admin console needs. */
export type AiCatalogModel = AiModelRef & {
  description: string;
  created: number;
  inputModalities: string[];
  outputModalities: string[];
  cacheReadPrice: number | null;
  /** Dollars per million image-output tokens: the figure `imagePrice` is estimated from. */
  imageTokenPrice: number | null;
  webSearchPrice: number | null;
  moderated: boolean;
  expiresAt: string | null;
  knowledgeCutoff: string | null;
  supportedParameters: string[];
};

export type AiCatalog = { fetchedAt: string; models: AiCatalogModel[] };

export type AiCaps = {
  images: boolean;
  webSearch: boolean;
  customAgents: boolean;
  connectors: boolean;
  api: boolean;
};

export const DEFAULT_AI_CAPS: AiCaps = {
  images: true,
  webSearch: true,
  customAgents: true,
  connectors: true,
  api: true,
};

/** Set by a platform admin, per workspace. */
export type AiGrant = {
  enabled: boolean;
  models: AiModelRef[];
  /** Millionths of a US dollar per calendar month (UTC). Null means no cap. */
  monthlyBudgetMicros: number | null;
  caps: AiCaps;
};

export type AiAudience = "members" | "admins";

/**
 * How hard a reasoning model thinks before it answers. "auto" sends nothing, so the model
 * keeps its own default; the rest map onto OpenRouter's `reasoning.effort`. Models that cannot
 * reason ignore it.
 */
export const AI_EFFORTS = ["auto", "minimal", "low", "medium", "high"] as const;
export type AiEffort = (typeof AI_EFFORTS)[number];
export const AI_EFFORT_LABELS: Record<AiEffort, { label: string; hint: string }> = {
  auto: { label: "Auto", hint: "The model’s own default" },
  minimal: { label: "Minimal", hint: "Answers fastest, barely thinks" },
  low: { label: "Low", hint: "Quick, light thinking" },
  medium: { label: "Medium", hint: "Balanced speed and care" },
  high: { label: "High", hint: "Thinks longest; slowest and costliest" },
};
export const isAiEffort = (v: unknown): v is AiEffort =>
  typeof v === "string" && (AI_EFFORTS as readonly string[]).includes(v);

/** Set by a workspace admin, inside what the grant allows. */
export type WorkspaceAiSettings = {
  features: Record<AiFeature, boolean>;
  access: {
    /** Who may use AI at all. */
    use: AiAudience;
    /** Who may create and edit custom agents, skills and connections. */
    build: AiAudience;
    /** Guests never get the agent; this lets them use writing tools on pages they can edit. */
    guests: boolean;
  };
  models: {
    /** Models offered in Easel Agent. Empty means every granted model that can use tools. */
    agent: string[];
    /** Models offered to custom agents. Empty means every granted model that can use tools. */
    customAgents: string[];
    defaultAgent: string | null;
    defaultCustomAgent: string | null;
    /** Used by writing tools, AI blocks, autofill and helpers. Null means the cheapest granted. */
    fast: string | null;
    /** Used by Mail's Auto labels and summaries. Null means the fast model. */
    mail: string | null;
    image: string | null;
    /** Default thinking effort for agent replies; people can change it per message. */
    effort: AiEffort;
  };
  permissions: {
    /** Teamspaces AI never reads from or writes to, whoever is asking. */
    excludedTeamspaceIds: string[];
    createPages: boolean;
    editPages: boolean;
    editDatabases: boolean;
    /** Move pages to Trash. Nothing AI does deletes for good. */
    trash: boolean;
    webSearch: boolean;
    /** Changes to existing pages are proposed for approval instead of applied. */
    reviewEdits: boolean;
  };
  privacy: {
    /** Only route to providers with zero data retention. Some models become unavailable. */
    zeroRetention: boolean;
  };
  /** Extra guidance every agent in the workspace follows. */
  instructions: string;
};

export const DEFAULT_AI_SETTINGS: WorkspaceAiSettings = {
  features: {
    agent: true,
    customAgents: true,
    writing: true,
    blocks: true,
    images: true,
    autofill: true,
    qa: true,
    research: true,
    connectors: true,
    api: false,
  },
  access: { use: "members", build: "members", guests: false },
  models: {
    agent: [],
    customAgents: [],
    defaultAgent: null,
    defaultCustomAgent: null,
    fast: null,
    mail: null,
    image: null,
    effort: "auto",
  },
  permissions: {
    excludedTeamspaceIds: [],
    createPages: true,
    editPages: true,
    editDatabases: true,
    trash: false,
    webSearch: true,
    reviewEdits: false,
  },
  privacy: { zeroRetention: false },
  instructions: "",
};

/** Why AI is not available, in the order they are checked. */
export type AiUnavailableReason =
  | "not_configured"
  | "platform_off"
  | "workspace_off"
  | "no_models"
  | "role"
  | "over_budget";

/** What the app shell hands every client component (`useAi()`). */
export type AiClientState = {
  /** The workspace has AI and this person may use it. */
  enabled: boolean;
  reason: AiUnavailableReason | null;
  features: Record<AiFeature, boolean>;
  canBuild: boolean;
  isAdmin: boolean;
  models: {
    agent: AiModelRef[];
    customAgents: AiModelRef[];
    image: AiModelRef[];
    defaultAgent: string | null;
    defaultCustomAgent: string | null;
    fast: string | null;
    /** Mail's Auto labels and summaries: the workspace's pick, else the fast model. */
    mail: string | null;
    defaultImage: string | null;
    effort: AiEffort;
  };
  permissions: WorkspaceAiSettings["permissions"];
};

export type AiUsage = {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  /** Millionths of a US dollar, as charged by OpenRouter. */
  costMicros: number;
};

export const ZERO_USAGE: AiUsage = {
  promptTokens: 0,
  completionTokens: 0,
  cachedTokens: 0,
  costMicros: 0,
};

/** One "credit" is a tenth of a cent, so a free model costs nothing and $1 is 1,000 credits. */
export const MICROS_PER_CREDIT = 1000;
export const microsToCredits = (micros: number): number => micros / MICROS_PER_CREDIT;
export const microsToUsd = (micros: number): number => micros / 1_000_000;

/**
 * The events of every streamed AI response (`text/event-stream`, one JSON object per `data:`
 * line). Simple completions only send `text`, `done` and `error`; the agent sends the rest.
 */
export type AiStreamEvent =
  | { t: "text"; v: string }
  | { t: "reasoning"; v: string }
  | {
      t: "tool";
      id: string;
      name: string;
      label: string;
      state: "running" | "done" | "error";
      detail?: string;
      result?: unknown;
      /** The conversation this step started (another agent's, for `call_agent`). */
      threadId?: string;
    }
  | { t: "cite"; n: number; pageId?: string; url?: string; title: string; icon?: string | null }
  | { t: "suggest"; id: string; pageId: string; edits: AiSuggestedEdit[] }
  | {
      t: "artifact";
      kind: "page" | "database" | "row" | "image";
      id: string;
      title: string;
      icon?: string | null;
      url?: string;
    }
  | {
      t: "meta";
      threadId?: string;
      runId?: string;
      messageId?: string;
      model?: string;
      title?: string;
    }
  | { t: "done"; usage: AiUsage; finish: "stop" | "length" | "steps" | "cancelled" | "budget" }
  /**
   * The reply is paused while another agent works (see `ToolContext.canPark`): the stream ends
   * here, and the reply carries on, to be re-joined, once that agent has answered.
   */
  | { t: "paused"; reason: string }
  | { t: "error"; code: string; message: string };

/** A proposed change to one block of a page, applied by the editor when the person accepts it. */
export type AiSuggestedEdit = {
  id: string;
  kind: "replace" | "insert_after" | "delete";
  /** The block the edit applies to (for insert_after: the block to insert under; null = top). */
  blockId: string | null;
  /** Plain text of the block before, for showing the change and for checking it is still there. */
  before: string;
  /** Markdown of the new content. Empty for delete. */
  after: string;
  note?: string;
};
