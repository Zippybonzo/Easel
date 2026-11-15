import type { ChatMessage } from "../openrouter";

/**
 * What a conversation costs to continue. Every earlier message is re-sent on every step of every
 * later turn, so old tool output is the biggest line on the bill. The rules:
 *
 *   - a tool result enters the context at most `TOOL_RESULT_CAP` characters long;
 *   - stored turns keep tool results at `STORED_RESULT_CAP`;
 *   - the two most recent turns are replayed as stored; older turns keep what was said and which
 *     tools ran, but their tool results and long tool arguments shrink to a stub;
 *   - past `HISTORY_BUDGET` characters, the oldest turns are dropped whole (so every tool call
 *     still has its result, which providers require).
 */

export const TOOL_RESULT_CAP = 12_000;
export const STORED_RESULT_CAP = 5_000;
const OLD_RESULT_CAP = 240;
const OLD_ARGS_CAP = 600;
const RECENT_TURNS = 2;
export const HISTORY_BUDGET = 60_000;

export function capText(text: string, cap: number): string {
  if (text.length <= cap) return text;
  const cut = text.slice(0, cap);
  const newline = cut.lastIndexOf("\n");
  const kept = newline > cap * 0.7 ? cut.slice(0, newline) : cut;
  return `${kept}\n[… ${text.length - kept.length} more characters cut. Ask for a narrower part if you need it.]`;
}

/** A turn as stored in `ai_messages.context_json`: tool results trimmed for the next turn. */
export function forStorage(context: ChatMessage[]): ChatMessage[] {
  return context.map((m) =>
    m.role === "tool" ? { ...m, content: capText(m.content, STORED_RESULT_CAP) } : m,
  );
}

/**
 * Citation numbers belong to one reply: the next run numbers its sources from [1] again. A
 * number left in an old tool result would point at the wrong source if the model reused it, so
 * old results lose them (the model is told to read a source again to cite it).
 */
export function withoutCitations(text: string): string {
  return text
    .replace(/ · cite as \[\d+\]/g, "")
    .replace(/\{"n":\d+,/g, "{")
    .replace(/ \[\d+\]:/g, ":");
}

function shrink(message: ChatMessage): ChatMessage {
  if (message.role === "tool") {
    const content = withoutCitations(message.content);
    return {
      ...message,
      content:
        content.length <= OLD_RESULT_CAP
          ? content
          : `${content.slice(0, OLD_RESULT_CAP)}… [earlier result shortened; call the tool again if you need it]`,
    };
  }
  if (message.role === "assistant" && message.tool_calls?.length)
    return {
      ...message,
      tool_calls: message.tool_calls.map((call) =>
        call.function.arguments.length <= OLD_ARGS_CAP
          ? call
          : {
              ...call,
              function: {
                ...call.function,
                arguments: JSON.stringify({ omitted: "long arguments" }),
              },
            },
      ),
    };
  return message;
}

const size = (messages: ChatMessage[]) =>
  messages.reduce((n, m) => n + JSON.stringify(m).length, 0);

/** Earlier turns, oldest first, each the user's message followed by the agent's context. */
export function compactHistory(turns: ChatMessage[][]): ChatMessage[] {
  const shaped = turns.map((turn, index) =>
    index >= turns.length - RECENT_TURNS ? turn : turn.map(shrink),
  );
  let total = shaped.reduce((n, turn) => n + size(turn), 0);
  let start = 0;
  while (start < shaped.length - 1 && total > HISTORY_BUDGET) {
    total -= size(shaped[start]!);
    start++;
  }
  return shaped.slice(start).flat();
}

/** True when a stored message list is usable as provider context (tool calls all answered). */
export function wellFormed(messages: ChatMessage[]): boolean {
  const open = new Set<string>();
  for (const m of messages) {
    if (m.role === "assistant") for (const call of m.tool_calls ?? []) open.add(call.id);
    else if (m.role === "tool") open.delete(m.tool_call_id);
  }
  return open.size === 0;
}
