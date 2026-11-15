import { all } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import type { Block } from "./markdown";

/**
 * Embedded agents are exported as a line naming the agent ("Agent: Weekly digest"). The block
 * only stores the agent's id, so names are looked up here, in one query per page, and only
 * for agents in the page's own workspace.
 */

export function collectAgentIds(blocks: Block[]): string[] {
  const ids = new Set<string>();
  const walk = (list: Block[]) => {
    for (const block of list ?? []) {
      const id = block.props?.agentId;
      if (block.type === "agentEmbed" && typeof id === "string" && id) ids.add(id);
      if (block.children?.length) walk(block.children);
    }
  };
  walk(blocks);
  return [...ids];
}

export function applyAgentNames(blocks: Block[], names: Map<string, string>): Block[] {
  return (blocks ?? []).map((block) => {
    const next =
      block.type === "agentEmbed"
        ? {
            ...block,
            props: {
              ...block.props,
              agentName: names.get(String(block.props?.agentId ?? "")) ?? "",
            },
          }
        : block;
    return block.children?.length
      ? { ...next, children: applyAgentNames(block.children, names) }
      : next;
  });
}

export async function withAgentNames(
  blocks: Block[],
  workspaceId: string | null,
): Promise<Block[]> {
  const ids = collectAgentIds(blocks);
  if (!ids.length || !workspaceId) return blocks;
  const names = new Map<string, string>();
  for (const slice of chunked(ids.slice(0, 200))) {
    const rows = await all<{ id: string; name: string }>(
      `SELECT id, name FROM ai_agents WHERE workspace_id = ? AND id IN (${placeholders(slice)})`,
      [workspaceId, ...slice],
    );
    for (const row of rows) names.set(row.id, row.name);
  }
  return applyAgentNames(blocks, names);
}

/** "Agent: Weekly digest", or a plain label when the agent is gone or unnamed. */
export const agentLine = (block: Block): string => {
  const name = String(block.props?.agentName ?? "").trim();
  return name ? `Agent: ${name}` : "Agent: Custom agent";
};
