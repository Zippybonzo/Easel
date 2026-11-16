import { readQuietReply } from "@/ai/leaked-tools";
import type { ChatMessage } from "./conversation-store";
import type { AgentTurn, RunMark, UserTurn } from "./parts";

/**
 * How a conversation is laid out once background runs share it with the person (an agent's one
 * continuing thread): each run's question and answer become one section of the agent's own work,
 * and a stretch of runs that had nothing to say folds into a single row, so an agent that checks
 * in every hour reads as a steady stream rather than a column of empty exchanges. Pure, so the
 * rules are tested without a browser.
 */

export type RunEntry = {
  /** The question's message id (the section's key). */
  id: string;
  run: RunMark;
  /** What the run was asked, as the person may read it. */
  asked: string;
  reply: { id: string; turn: AgentTurn; streaming?: boolean } | null;
  quiet: boolean;
};

export type ConversationRow =
  | { kind: "message"; message: ChatMessage; index: number }
  | { kind: "run"; entry: RunEntry; index: number }
  | { kind: "quiet"; entries: RunEntry[]; index: number };

/** What a check-in asked before its question carried a `RunMark` (stored before Nov 2026). */
const LEGACY_CHECK_IN = /This is a check-in\. Look at what you are responsible for/;
const QUIET_WORD = "NOTHING_TO_DO";

/** The run a question came from: its mark, or a check-in recognised by its standing orders. */
function runOf(message: ChatMessage | undefined): RunMark | null {
  if (message?.role !== "user") return null;
  if (message.turn.run) return message.turn.run;
  if (!LEGACY_CHECK_IN.test(message.turn.text)) return null;
  return { kind: "check_in", label: "Check-in", at: message.createdAt ?? "" };
}

/** Whether a stored reply said anything once leaked tool calls and the quiet word are gone. */
function saidNothing(turn: AgentTurn): boolean {
  const text = turn.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n");
  return readQuietReply(text, QUIET_WORD).quiet && !turn.parts.some((p) => p.type === "error");
}

/** Quiet runs in a row before they fold into one line. */
export const QUIET_GROUP_MIN = 2;

export function conversationRows(messages: ChatMessage[]): ConversationRow[] {
  const rows: ConversationRow[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]!;
    const run = runOf(message);
    if (!run || message.role !== "user") {
      rows.push({ kind: "message", message, index: i });
      continue;
    }
    const legacy = !message.turn.run;
    const next = messages[i + 1];
    const reply = next?.role === "assistant" ? next : null;
    if (reply) i++;
    const entry: RunEntry = {
      id: message.id,
      run,
      // An old check-in's question is its standing orders: not worth showing.
      asked: legacy ? "" : message.turn.text,
      reply: reply ? { id: reply.id, turn: reply.turn, streaming: reply.streaming } : null,
      quiet:
        !!run.quiet ||
        !!reply?.turn.quiet ||
        // Before quiet runs were marked, one that leaked a tool call was saved as a reply.
        (legacy && !!reply?.turn.finish && saidNothing(reply.turn)),
    };
    const last = rows[rows.length - 1];
    if (entry.quiet && last?.kind === "quiet") last.entries.push(entry);
    else if (entry.quiet && last?.kind === "run" && last.entry.quiet)
      rows[rows.length - 1] = { kind: "quiet", entries: [last.entry, entry], index: last.index };
    else rows.push({ kind: "run", entry, index: i });
  }
  // A lone quiet run is a section of its own; only a stretch folds.
  return rows.map((row) =>
    row.kind === "quiet" && row.entries.length < QUIET_GROUP_MIN
      ? { kind: "run", entry: row.entries[0]!, index: row.index }
      : row,
  );
}

/** What a section says it did, in a few words, beside its heading. */
export function runSummary(entry: RunEntry, working: boolean): string {
  const turn = entry.reply?.turn;
  const steps = turn?.parts.flatMap((p) => (p.type === "tools" ? p.steps : [])) ?? [];
  if (working) {
    const running = steps.filter((s) => s.state === "running").at(-1);
    return running ? `${running.label}…` : "Working…";
  }
  if (turn?.parts.some((p) => p.type === "error") || turn?.finish === "error")
    return "Didn’t finish";
  if (entry.quiet) return steps.length ? "Looked, nothing to raise" : "Nothing to raise";
  if (!turn) return "";
  return steps.length ? `${steps.length} ${steps.length === 1 ? "step" : "steps"}` : "";
}
