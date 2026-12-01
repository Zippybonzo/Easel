import type { ChatMessage, FunctionTool } from "../../openrouter";
import type { AgentTool } from "../types";

/**
 * Deferred tools. Every tool definition a run may use used to be sent on every step, and the
 * big ones (`build_structure`, `create_database`, `add_properties`) cost more than everything a
 * typical run says. Now a run sends only its *core* tools, plus `load_tools`, and lists the rest
 * in its system prompt as a short menu (name, one line). The model loads what it needs and the
 * definitions of the loaded tools join the list from its next step on.
 *
 * Deferring changes *when* a definition is sent, never *whether* the run may use a tool. The
 * list this file receives has already been through the toolsets, the workspace's AI permissions
 * and the person's role (`builtinTools`), so a forbidden tool is neither on the menu nor
 * loadable: it is simply not in the list.
 *
 * How a tool becomes loaded, in the order it is decided:
 *   1. the caller preloads it (`RunAgentInput.preload`: research reads links, a comment mention
 *      comments), where the need is known without a step to find out;
 *   2. the conversation so far already used it (a multi-turn chat doesn't pay to load twice);
 *   3. the model calls `load_tools` with its name;
 *   4. the model calls it without loading it first. The call runs anyway (it has been allowed
 *      since the run began) and the tool is loaded from then on, so skipping `load_tools` costs
 *      no extra step.
 *
 * Prompt caching. The system prompt, and so the menu, is built once and never changes during a
 * run, and the core definitions always come first and in a fixed order. Loaded definitions are
 * only ever appended after them, in the order they were loaded. So loading changes the tool list
 * once per batch and costs one cache miss on the step that follows; every other step, and every
 * step before the first load, hits the cache as before.
 */

export const LOAD_TOOLS = "load_tools";

/** A run with more connected (MCP and HTTP) tools than this defers all of them. */
export const CONNECTED_DEFER_ABOVE = 4;
/** A run that may call more agents than this defers `call_agent`, which names each of them. */
export const DELEGATES_DEFER_ABOVE = 3;

/** The menu's headings, in the order they are shown. Anything else follows, in tool order. */
const GROUP_ORDER = [
  "Building",
  "Reading more",
  "Bases",
  "Pages",
  "People and messages",
  "Mail",
  "Memory",
  "Watching",
  "Other agents",
];

/** The first sentence of a description, cut to fit a menu line. For tools with no `summary`. */
export const firstLine = (text: string, max = 80): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  const sentence = flat.split(/(?<=[.!?])\s/)[0] ?? flat;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
};

/** The menu for the system prompt: deferred tools grouped under headings, then the one rule. */
export function deferredMenu(deferred: AgentTool[]): string[] {
  if (!deferred.length) return [];
  const groups = new Map<string, AgentTool[]>();
  for (const tool of deferred) {
    const group = tool.group ?? "More";
    groups.set(group, [...(groups.get(group) ?? []), tool]);
  }
  const rank = (group: string) => {
    const i = GROUP_ORDER.indexOf(group);
    return i < 0 ? GROUP_ORDER.length : i;
  };
  const headings = [...groups.keys()]
    .map((group, i) => ({ group, i }))
    .sort((a, b) => rank(a.group) - rank(b.group) || a.i - b.i);
  const lines = ["More tools, not loaded yet:"];
  for (const { group } of headings) {
    lines.push(`${group}:`);
    for (const tool of groups.get(group) ?? [])
      lines.push(`- ${tool.name} — ${tool.summary ?? firstLine(tool.description)}`);
  }
  lines.push(
    "To use one of these, call load_tools with its name first; you can load several at once.",
  );
  return lines;
}

const reportKey = (names: string[]) => names.join("\u0000");

const definitionOf = (tool: AgentTool): FunctionTool => ({
  type: "function",
  function: { name: tool.name, description: tool.description, parameters: tool.parameters },
});

/** What `load` did with the names it was given. */
export type LoadResult = {
  /** Newly loaded by this call. */
  added: string[];
  /** Loaded before, or core tools that were never deferred. */
  already: string[];
  /** Not a deferred tool this run may use: misspelt, forbidden or not offered at all. */
  unknown: string[];
};

/**
 * The run's tool list and what has been loaded from it. Built once, from every tool the run may
 * use, in the order the run lists them.
 */
export class ToolLoader {
  /** Every tool the run may call, loaded or not, by name (including `load_tools`). */
  readonly all = new Map<string, AgentTool>();
  readonly core: AgentTool[] = [];
  readonly deferred = new Map<string, AgentTool>();
  /** In the order they were loaded, which is the order their definitions are appended. */
  private readonly loaded = new Set<string>();
  /**
   * What `noteCalls` did for each `load_tools` call of the step, by the names it was given, for
   * the tool to report. The names are loaded before the step's calls run (see `noteCalls`), so by
   * the time the tool runs they would all read as "already available".
   */
  private readonly reports = new Map<string, LoadResult>();

  constructor(tools: AgentTool[]) {
    for (const tool of tools) {
      this.all.set(tool.name, tool);
      if (tool.defer) this.deferred.set(tool.name, tool);
      else this.core.push(tool);
    }
    if (this.deferred.size) {
      const loader = loadToolsTool(this);
      this.core.push(loader);
      this.all.set(loader.name, loader);
    }
  }

  /** Loads what it can; the rest is reported, never thrown. Loading twice is harmless. */
  load(names: string[]): LoadResult {
    const result: LoadResult = { added: [], already: [], unknown: [] };
    for (const raw of names) {
      const name = String(raw).trim();
      if (!name) continue;
      if (this.loaded.has(name) || (this.all.has(name) && !this.deferred.has(name))) {
        if (!result.already.includes(name)) result.already.push(name);
      } else if (this.deferred.has(name)) {
        this.loaded.add(name);
        result.added.push(name);
      } else if (!result.unknown.includes(name)) result.unknown.push(name);
    }
    return result;
  }

  /**
   * Loads what a batch of tool calls refers to, in order: the names given to `load_tools` and
   * any deferred tool called directly. The loop calls it for each step's calls before running
   * them, and for the conversation so far when a run starts, so the same rule produces the same
   * order both times (and so the same tool list, turn after turn).
   */
  noteCalls(calls: { function: { name: string; arguments: string } }[]): void {
    for (const call of calls) {
      const name = call.function.name;
      if (name === LOAD_TOOLS) {
        try {
          const names = (JSON.parse(call.function.arguments) as { names?: unknown })?.names;
          if (!Array.isArray(names)) continue;
          const asked = names.filter((n): n is string => typeof n === "string");
          this.reports.set(reportKey(asked), this.load(asked));
        } catch {}
      } else if (this.deferred.has(name)) this.load([name]);
    }
  }

  /** Loads what earlier turns used (see `noteCalls`). */
  /** The deferred tools loaded so far, in load order (what a parked run saves). */
  loadedNames(): string[] {
    return [...this.loaded];
  }

  noteHistory(history: ChatMessage[] | undefined): void {
    for (const message of history ?? [])
      if (message.role === "assistant" && message.tool_calls?.length)
        this.noteCalls(message.tool_calls);
    this.reports.clear();
  }

  /** What loading `names` did when this step's calls were noted, or loads them now. */
  report(names: string[]): LoadResult {
    const key = reportKey(names);
    const noted = this.reports.get(key);
    this.reports.delete(key);
    return noted ?? this.load(names);
  }

  isLoaded(name: string): boolean {
    return this.loaded.has(name);
  }

  /** The core definitions, in their fixed order. */
  coreDefinitions(): FunctionTool[] {
    return this.core.map(definitionOf);
  }

  /** The loaded definitions, in the order they were loaded: only ever appended to. */
  loadedDefinitions(): FunctionTool[] {
    return [...this.loaded].map((name) => definitionOf(this.deferred.get(name) as AgentTool));
  }
}

/** `load_tools`: the way to ask for deferred tools by name. */
function loadToolsTool(loader: ToolLoader): AgentTool {
  const list = (names: string[]) => names.join(", ");
  return {
    name: LOAD_TOOLS,
    description:
      "Loads tools from the “More tools” list in your instructions so you can use them. Name every tool you will need in one call.",
    parameters: {
      type: "object",
      properties: {
        names: {
          type: "array",
          items: { type: "string" },
          description: "Tool names from that list.",
        },
      },
      required: ["names"],
      additionalProperties: false,
    },
    kind: "read",
    // People see the step, not the tool names: it's housekeeping, said as such.
    label: () => "Getting the right tools ready",
    run: async (args) => {
      const names = Array.isArray(args.names)
        ? args.names.filter((n): n is string => typeof n === "string").slice(0, 40)
        : [];
      if (!names.length)
        return {
          content: "Name the tools to load, from the “More tools” list in your instructions.",
          isError: true,
        };
      const { added, already, unknown } = loader.report(names);
      const parts: string[] = [];
      if (added.length) parts.push(`Loaded ${list(added)}: you can use them now.`);
      if (already.length) parts.push(`Already available: ${list(already)}.`);
      if (unknown.length)
        parts.push(
          `Not loaded: ${list(unknown)}. Those are not tools you can load here. Loadable: ${list([...loader.deferred.keys()])}.`,
        );
      return {
        content: parts.join(" "),
        detail: added.length
          ? `${added.length} ${added.length === 1 ? "tool" : "tools"}`
          : "Nothing new",
        isError: unknown.length > 0,
      };
    },
  };
}
