/**
 * Tool calls a model wrote out as text instead of making them. It happens most on a run's last
 * step, when tools are switched off but the model still has one in mind, and with models whose
 * provider passes their native call syntax through as content: Anthropic's `<function_calls>`,
 * Hermes/Qwen `<tool_call>`, DeepSeek's `<｜tool▁calls▁begin｜>`, Kimi's sections, Mistral's
 * `[TOOL_CALLS]`, Llama's `<|python_tag|>`, OpenAI's harmony channels, or a bare JSON call.
 * None of it is meant for a person, and none of it ran. Pure, so the server (what is stored
 * and what counts as a reply) and the browser (what is drawn) strip the same things.
 */

/** Paired markup, removed with everything inside it (or to the end, if it was cut off). */
const BLOCKS: RegExp[] = [
  /<function_calls>[\s\S]*?(?:<\/function_calls>|$)/gi,
  /<invoke\b[\s\S]*?(?:<\/invoke>|$)/gi,
  /<function_results>[\s\S]*?(?:<\/function_results>|$)/gi,
  /<tool_calls?>[\s\S]*?(?:<\/tool_calls?>|$)/gi,
  /<tool_use>[\s\S]*?(?:<\/tool_use>|$)/gi,
  /<\|tool_calls?_section_begin\|>[\s\S]*?(?:<\|tool_calls?_section_end\|>|$)/gi,
  // Outer pairs before inner ones, each closed by its own marker, so the inner end can't stop
  // the outer match early.
  /<\|tool_calls_begin\|>[\s\S]*?(?:<\|tool_calls_end\|>|$)/gi,
  /<\|tool_call_begin\|>[\s\S]*?(?:<\|tool_call_end\|>|$)/gi,
  /<｜tool▁calls▁begin｜>[\s\S]*?(?:<｜tool▁calls▁end｜>|$)/g,
  /<｜tool▁call▁begin｜>[\s\S]*?(?:<｜tool▁call▁end｜>|$)/g,
  /<\|tool_call\|>[\s\S]*?(?:<\|\/tool_call\|>|<\|eom_id\|>|$)/gi,
  /<\|python_tag\|>[\s\S]*$/gi,
  /\[TOOL_CALLS\][\s\S]*$/g,
  /<\|start\|>[\s\S]*?(?:<\|call\|>|<\|end\|>|$)/gi,
  /<\|channel\|>[^<]*to=functions\.[\s\S]*?(?:<\|call\|>|<\|end\|>|$)/gi,
];

/** A line that is only a harmony-style address ("to=functions.search"). */
const ADDRESS_LINE = /^[ \t]*(?:assistant[ \t]+)?(?:commentary[ \t]+)?to=functions\.[\w-]+.*$/gim;

/** A JSON object shaped like a tool call, given whole as a message or a fenced block. */
function looksLikeCall(value: unknown, names: ReadonlySet<string> | null): boolean {
  if (Array.isArray(value)) return value.length > 0 && value.every((v) => looksLikeCall(v, names));
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const fn =
    v.function && typeof v.function === "object" ? (v.function as Record<string, unknown>) : null;
  const name =
    typeof v.name === "string"
      ? v.name
      : typeof v.tool === "string"
        ? v.tool
        : typeof v.tool_name === "string"
          ? v.tool_name
          : typeof fn?.name === "string"
            ? fn.name
            : null;
  if (!name) return false;
  const hasArgs =
    "arguments" in v ||
    "parameters" in v ||
    "args" in v ||
    "input" in v ||
    (fn !== null && "arguments" in fn);
  if (!hasArgs) return false;
  // Without the run's tool names, the shape alone has to be convincing.
  return names ? names.has(name) : /^[a-z][a-z0-9_]{2,63}$/.test(name);
}

function parsedCall(text: string, names: ReadonlySet<string> | null): boolean {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return false;
  try {
    return looksLikeCall(JSON.parse(trimmed), names);
  } catch {
    return false;
  }
}

/**
 * The text with any written-out tool calls taken out. `toolNames`, when known, makes the JSON
 * check exact: only an object naming one of the run's tools counts as a call.
 */
export function stripLeakedToolCalls(text: string, toolNames?: Iterable<string>): string {
  if (!text) return text;
  const names = toolNames ? new Set(toolNames) : null;
  let out = text;
  for (const pattern of BLOCKS) out = out.replace(pattern, "");
  out = out.replace(ADDRESS_LINE, "");
  // Fenced blocks that hold nothing but a call.
  out = out.replace(/```(?:json|tool_call|tool)?[ \t]*\n([\s\S]*?)```/gi, (block, body: string) =>
    parsedCall(body, names) ? "" : block,
  );
  // A message that is nothing but a call.
  if (parsedCall(out, names)) return "";
  if (out === text) return text;
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Whether a background run's reply means "nothing to say", and what of it is worth keeping.
 * Quiet is: nothing left once leaked calls are gone, or the quiet word as the last thing said,
 * however it was dressed up (`NOTHING_TO_DO`, **NOTHING_TO_DO**, "NOTHING_TO_DO."). Words
 * before it are the run thinking aloud: kept as its notes, never sent as a message. A quiet word
 * anywhere else is taken out of a reply that does have something to say.
 */
export function readQuietReply(
  text: string,
  word: string,
  toolNames?: Iterable<string>,
): { quiet: boolean; text: string } {
  const cleaned = stripLeakedToolCalls(text, toolNames).trim();
  if (!cleaned) return { quiet: true, text: "" };
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Markup may open it ("**", a quote, a bracket) and markup or punctuation close it; the
  // sentence before it keeps its own full stop.
  const opening = "[\\s*_`\"'“‘(\\[-]*";
  const closing = "[\\s*_`\"'”’)\\].,:;!-]*";
  const atEnd = new RegExp(`${opening}${escaped}${closing}$`);
  if (atEnd.test(cleaned)) return { quiet: true, text: cleaned.replace(atEnd, "").trim() };
  const anywhere = new RegExp(`[*_\`"]*${escaped}[*_\`"]*`, "g");
  return {
    quiet: false,
    text: cleaned
      .replace(anywhere, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  };
}
