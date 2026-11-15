import { all } from "../../../db/client";
import type { AgentTool } from "../types";
import { ToolError } from "./access";

/**
 * Looks back through earlier messages. A run only sees the last dozen turns of its thread (and
 * shortened ones at that), so an agent that has been going for weeks can't see what was said
 * early on unless it searches for it. Only the signed-in person's own conversations are read.
 */

const MAX_TERMS = 6;
const SNIPPET = 320;

const like = (term: string) => `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

type Row = {
  id: string;
  role: "user" | "assistant";
  parts_json: string | null;
  created_at: string;
  thread_id: string;
  title: string | null;
};

/** The words a stored message holds: the person's text, or the text parts of the reply. */
export function messageText(row: Pick<Row, "role" | "parts_json">): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.parts_json ?? "null");
  } catch {
    return "";
  }
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!first || typeof first !== "object") return "";
  if (row.role === "user") return String((first as { text?: unknown }).text ?? "");
  const parts = (first as { parts?: unknown }).parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((p): p is { type: "text"; text: string } => p?.type === "text")
    .map((p) => p.text)
    .join("\n");
}

/** A window of `text` around the first term that appears in it. */
export function snippetAround(text: string, terms: string[]): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const lower = flat.toLowerCase();
  const at = Math.min(
    ...terms.map((t) => lower.indexOf(t.toLowerCase())).filter((i) => i >= 0),
    Number.POSITIVE_INFINITY,
  );
  if (!Number.isFinite(at) || flat.length <= SNIPPET) return flat.slice(0, SNIPPET);
  const start = Math.max(0, at - SNIPPET / 3);
  const end = Math.min(flat.length, start + SNIPPET);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

export const searchMessagesTool: AgentTool = {
  name: "search_messages",
  defer: true,
  group: "People and messages",
  summary: "Search earlier messages in this conversation, including old ones",
  description:
    "Searches earlier messages, both the person's and yours, including ones too old to still be in your context. Use it when the person refers to something said before, or you need a decision, name, date or detail from earlier in the conversation. Matches messages containing every word of the query. scope \"all\" also searches the person's other conversations with you.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Words to look for. Short and specific works best." },
      scope: {
        type: "string",
        enum: ["thread", "all"],
        description: "thread (default): this conversation. all: every conversation with you.",
      },
      limit: { type: "integer", minimum: 1, maximum: 12, description: "Default 6." },
    },
    required: ["query"],
    additionalProperties: false,
  },
  kind: "read",
  label: (args) =>
    `Searching earlier messages for “${String(args.query ?? "")
      .trim()
      .slice(0, 40)}”`,
  async run(args, ctx) {
    const terms = String(args.query ?? "")
      .split(/\s+/)
      .map((t) => t.replace(/["'*]/g, "").trim())
      .filter((t) => t.length >= 2)
      .slice(0, MAX_TERMS);
    if (!terms.length) throw new ToolError("Give a few words to look for.");
    const everywhere = args.scope === "all";
    if (!everywhere && !ctx.threadId)
      return { content: "There is no earlier conversation to search yet.", detail: "Nothing yet" };
    const limit = Math.max(1, Math.min(12, Math.trunc(Number(args.limit) || 6)));

    const where = [
      "m.workspace_id = ?",
      "t.user_id = ?",
      "t.workspace_id = ?",
      everywhere ? "t.agent_id IS ?" : "m.thread_id = ?",
      ...terms.map(() => "m.parts_json LIKE ? ESCAPE '\\'"),
    ];
    const rows = await all<Row>(
      `SELECT m.id, m.role, m.parts_json, m.created_at, m.thread_id, t.title
         FROM ai_messages m JOIN ai_threads t ON t.id = m.thread_id
        WHERE ${where.join(" AND ")}
        ORDER BY m.id DESC LIMIT ?`,
      [
        ctx.workspaceId,
        ctx.actor.user.id,
        ctx.workspaceId,
        everywhere ? (ctx.agentId ?? null) : ctx.threadId,
        ...terms.map(like),
        limit * 3,
      ],
    );

    const hits = rows
      .map((row) => ({ row, text: messageText(row) }))
      // The words must be in what was said, not just in the stored markup around it.
      .filter(({ text }) => terms.every((t) => text.toLowerCase().includes(t.toLowerCase())))
      .slice(0, limit);
    if (!hits.length)
      return {
        content: `No earlier messages mention ${terms.map((t) => `“${t}”`).join(" and ")}. Try fewer or different words.`,
        detail: "No matches",
      };
    return {
      content: JSON.stringify(
        hits.map(({ row, text }) => ({
          from: row.role === "user" ? "the person" : "you",
          at: row.created_at.slice(0, 16).replace("T", " "),
          ...(everywhere && row.title ? { conversation: row.title } : {}),
          text: snippetAround(text, terms),
        })),
      ),
      detail: `${hits.length} ${hits.length === 1 ? "message" : "messages"}`,
    };
  },
};
