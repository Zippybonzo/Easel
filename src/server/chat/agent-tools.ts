import { plainBody } from "@/lib/chat/format";
import type { ChatMessage } from "@/lib/chat/types";
import { ToolError } from "../ai/agent/tools/access";
import type { AgentTool } from "../ai/agent/types";
import { all } from "../db/client";
import { type ChatCtx, type RoomRow, roomAccess } from "./access";
import { listMessages, searchMessages } from "./messages";

/**
 * Easel Chat for an agent answering in a room. Its answer is read by everyone in that room, so
 * it may only look at what they all could: this conversation, and public channels. Never the
 * asker's DMs, groups or private channels, whatever the asker could open themselves.
 */

const LINE_CHARS = 400;

type Names = {
  person: (id: string) => string | undefined;
  agent: (id: string) => string | undefined;
};

function line(m: ChatMessage, names: Names, room?: string): string {
  const who = m.agentId
    ? `${names.agent(m.agentId) ?? "An agent"} (agent)`
    : (names.person(m.authorId) ?? "Someone");
  const text = plainBody(m.body, {
    person: names.person,
    agent: names.agent,
    page: (id) => `[page ${id}]`,
  }).slice(0, LINE_CHARS);
  const when = m.createdAt.slice(0, 16).replace("T", " ");
  return `${room ? `${room} · ` : ""}${who}, ${when} UTC (message ${m.id}): ${m.kind === "system" ? `(${text})` : text}`;
}

const namesFrom = (d: {
  people: Record<string, { name: string }>;
  agents: Record<string, { name: string }>;
}): Names => ({
  person: (id) => d.people[id]?.name,
  agent: (id) => d.agents[id]?.name,
});

/** A public channel the asker can read, by `#name` or id. */
async function publicChannel(ctx: ChatCtx, ref: string): Promise<RoomRow | null> {
  const name = ref.replace(/^#/, "").trim().toLowerCase();
  const row = (
    await all<RoomRow>(
      "SELECT * FROM chat_rooms WHERE workspace_id = ? AND kind = 'channel' AND visibility = 'public' AND archived_at IS NULL AND (id = ? OR name = ?) LIMIT 1",
      [ctx.workspaceId, ref, name],
    )
  )[0];
  if (!row) return null;
  return (await roomAccess(ctx, row)).see ? row : null;
}

export function chatTools(ctx: ChatCtx, room: RoomRow): AgentTool[] {
  const here = room.kind === "channel" ? `#${room.name}` : "this conversation";
  const shareable = (r: { id: string; kind: string }, visibility?: string) =>
    r.id === room.id || (r.kind === "channel" && visibility === "public");

  const searchChat: AgentTool = {
    name: "search_chat",
    group: "Easel Chat",
    summary: "Search Easel Chat: this conversation and the public channels",
    description: `Searches messages in Easel Chat: ${here} and the workspace's public channels. Use it when someone refers to something said earlier, or the answer may already have been discussed. Every word must match. Results name the channel, who wrote it and when.`,
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to look for. Short and specific works best." },
        here_only: {
          type: "boolean",
          description: "Only this conversation. Default false.",
        },
        limit: { type: "integer", minimum: 1, maximum: 15, description: "Default 8." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    kind: "read",
    label: (args) =>
      `Searching Easel Chat for “${String(args.query ?? "")
        .trim()
        .slice(0, 40)}”`,
    async run(args) {
      const query = String(args.query ?? "").trim();
      if (!query) throw new ToolError("Give a few words to look for.");
      const limit = Math.max(1, Math.min(15, Math.trunc(Number(args.limit) || 8)));
      const found = await searchMessages(ctx, query, {
        roomId: args.here_only ? room.id : null,
        limit: 50,
      });
      const visibility = new Map(
        (
          await all<{ id: string; visibility: string }>(
            `SELECT id, visibility FROM chat_rooms WHERE id IN (${found.hits.map(() => "?").join(",") || "''"})`,
            found.hits.map((h) => h.room.id),
          )
        ).map((r) => [r.id, r.visibility]),
      );
      const hits = found.hits
        .filter((h) => shareable(h.room, visibility.get(h.room.id)))
        .slice(0, limit);
      if (!hits.length)
        return {
          content: `Nothing in ${args.here_only ? here : `${here} or the public channels`} mentions that. Try other words.`,
          detail: "No matches",
        };
      const names = namesFrom(found);
      return {
        content: hits
          .map((h) =>
            line(h.message, names, h.room.id === room.id ? here : `#${h.room.name ?? "channel"}`),
          )
          .join("\n"),
        detail: `${hits.length} message${hits.length === 1 ? "" : "s"}`,
      };
    },
  };

  const readChat: AgentTool = {
    name: "read_chat",
    group: "Easel Chat",
    summary: "Read earlier messages in this conversation, or a public channel",
    description: `Reads messages in Easel Chat, newest last. With no channel, ${here}: you were only shown its last few messages, so use this to look further back (before_message_id pages backwards). channel reads a public channel by #name instead.`,
    parameters: {
      type: "object",
      properties: {
        channel: { type: "string", description: "A public channel's #name. Omit for this one." },
        before_message_id: {
          type: "string",
          description: "Read the messages before this one (from an earlier result).",
        },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 30." },
      },
      additionalProperties: false,
    },
    kind: "read",
    label: (args) =>
      args.channel
        ? `Reading ${String(args.channel).slice(0, 40)}`
        : `Reading back through ${here}`,
    async run(args) {
      const limit = Math.max(1, Math.min(50, Math.trunc(Number(args.limit) || 30)));
      const target = args.channel ? await publicChannel(ctx, String(args.channel)) : room;
      if (!target) throw new ToolError(`There's no public channel called ${String(args.channel)}.`);
      let before: number | undefined;
      if (args.before_message_id) {
        const at = await all<{ seq: number }>(
          "SELECT seq FROM chat_messages WHERE id = ? AND room_id = ?",
          [String(args.before_message_id), target.id],
        );
        if (!at[0]) throw new ToolError("That message isn't in this conversation.");
        before = at[0].seq;
      }
      const page = await listMessages(ctx, target.id, { before, limit });
      const shown = page.messages.filter((m) => !m.deleted);
      const label = target.id === room.id ? here : `#${target.name}`;
      if (!shown.length) return { content: `No earlier messages in ${label}.`, detail: "Nothing" };
      const names = namesFrom(page);
      return {
        content: `${page.hasOlder ? `(Older messages exist: pass before_message_id ${shown[0]!.id}.)\n` : ""}${shown.map((m) => line(m, names)).join("\n")}`,
        detail: `${shown.length} message${shown.length === 1 ? "" : "s"} in ${label}`,
      };
    },
  };

  return [searchChat, readChat];
}
