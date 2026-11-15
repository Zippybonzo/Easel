import { generateJson } from "@/server/ai/complete";
import { modelFor, requireAi } from "@/server/ai/config";
import { threadWithMessages } from "@/server/ai/threads";
import { json, parseBody, route } from "@/server/api/handler";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { turnText } from "@/ui/ai/agent/parts";
import { z } from "zod";

const SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    description: { type: "string" },
    instructions: { type: "string" },
    icon: { type: "string" },
  },
  required: ["name", "description", "instructions", "icon"],
  additionalProperties: false,
};

/**
 * "Save as skill": one fast-model call drafts a reusable skill from a conversation. Nothing is
 * saved; the person edits the draft first.
 */
export const POST = route(async (request) => {
  const ctx = await requireWorkspaceContext();
  const ai = await requireAi(ctx, "agent");
  const { threadId } = await parseBody(request, z.object({ threadId: z.string().max(64) }));
  const { messages } = await threadWithMessages(ctx.workspace.id, ctx.user.id, threadId);
  const transcript = messages
    .slice(-8)
    .map((m) =>
      m.role === "user"
        ? `Person: ${m.turn.text.slice(0, 1500)}`
        : `Agent: ${turnText(m.turn).slice(0, 1500)}`,
    )
    .join("\n\n");
  const { value } = await generateJson<{
    name?: string;
    description?: string;
    instructions?: string;
    icon?: string;
  }>({
    ai,
    kind: "helper",
    userId: ctx.user.id,
    model: modelFor(ai, "fast"),
    maxTokens: 700,
    json: { name: "skill", schema: SCHEMA },
    messages: [
      {
        role: "system",
        content:
          "Turn this conversation into a reusable skill for an AI agent: what the person keeps asking for, generalised so it works next time on different input. name: 2-4 words, sentence case. description: one sentence on when to use it. instructions: numbered steps the agent follows, specific about structure and tone, under 150 words, no mention of this particular conversation's details. icon: one emoji.",
      },
      { role: "user", content: transcript.slice(0, 12_000) },
    ],
  });
  return json({
    draft: {
      name: String(value.name ?? "").slice(0, 80),
      description: String(value.description ?? "").slice(0, 300),
      instructions: String(value.instructions ?? "").slice(0, 8000),
      icon: String(value.icon ?? "").slice(0, 16) || null,
    },
  });
});
