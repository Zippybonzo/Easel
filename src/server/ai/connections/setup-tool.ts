import { and, eq } from "drizzle-orm";
import { db } from "../../db/client";
import { workspace } from "../../db/schema";
import type { AgentTool } from "../agent/types";
import { CONNECTION_PRESETS, presetById } from "./presets";

/**
 * `connect_tool`: what Easel Agent calls when someone says "connect GitHub". It never takes a
 * credential: it explains what the tool needs and points to the setup dialog, where the token
 * is pasted into a field that goes straight to the server and is sealed there.
 */
export function connectToolTool(): AgentTool {
  return {
    name: "connect_tool",
    description:
      "Help the person connect an external tool (GitHub, Linear, Jira, Slack, Google Drive, Notion, Sentry, a custom MCP server or their own HTTP endpoint). Returns what each needs and the link to the setup screen. Never ask the person to paste a token into this chat.",
    parameters: {
      type: "object",
      properties: {
        tool: {
          type: "string",
          enum: CONNECTION_PRESETS.map((p) => p.id),
          description: "The tool they want, if they named one.",
        },
      },
      additionalProperties: false,
    },
    kind: "read",
    label: (args) => {
      const p = presetById(typeof args.tool === "string" ? args.tool : null);
      return p ? `Looking up how to connect ${p.name}` : "Looking up connected tools";
    },
    run: async (args, ctx) => {
      const ws = await db().query.workspace.findFirst({
        where: and(eq(workspace.id, ctx.workspaceId)),
      });
      const base = `/w/${ws?.slug ?? ""}/ai/connections`;
      const chosen = presetById(typeof args.tool === "string" ? args.tool : null);
      if (chosen) {
        return {
          content: [
            `${chosen.name}: ${chosen.blurb}`,
            chosen.auth,
            "Steps:",
            ...chosen.steps.map((s, i) => `${i + 1}. ${s}`),
            `Docs: ${chosen.docsUrl}`,
            `Tell the person to open [the setup screen](${base}/new?preset=${chosen.id}) and paste the token there, never in this chat.`,
          ].join("\n"),
          detail: chosen.name,
        };
      }
      return {
        content: [
          "Tools that can be connected:",
          ...CONNECTION_PRESETS.map(
            (p) =>
              `- ${p.name} (${p.support === "token" ? "token" : p.support === "maybe" ? "token if enabled by an admin" : "bring your own MCP address"}): ${p.blurb}`,
          ),
          `Point the person to [Connected tools](${base}/new) to choose one. Never ask for a token in this chat.`,
        ].join("\n"),
        detail: "Connected tools",
      };
    },
  };
}
