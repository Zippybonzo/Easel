import type { AiRunTrigger } from "../../db/schema";
import { atLeast, resolvePagePermission } from "../../permissions";
import type { AgentPagePrompt } from "../agent/prompt";
import type { AgentActor } from "../agent/types";
import type { ResolvedAi } from "../config";
import { agentPageFor } from "./page";
import {
  describeAudience,
  pageAudience,
  pageForPrompt,
  parseAgentPage,
  storedBlocks,
} from "./page-memory";

/**
 * What a run takes from its agent's page when it starts. Loaded once and fixed for the run, so
 * the system prompt (and the provider's prompt cache) doesn't shift between steps.
 */

export type RunPage = {
  pageId: string;
  /** The text for the system prompt, or null when the page has nothing to add. */
  prompt: AgentPagePrompt | null;
  /** Whether this run may remember and forget. */
  memory: boolean;
};

/**
 * Runs that may write to the agent's memory. A person's request, and an agent's own schedule or
 * trigger, may. A run another agent started (a message, or a sub-agent call) may not: its prompt
 * was written by a model, and a model's words are not a reason to remember something.
 */
export function mayRemember(input: {
  ai: ResolvedAi;
  trigger: AiRunTrigger;
  depth: number;
}): boolean {
  return (
    input.ai.settings.permissions.editPages &&
    input.trigger !== "subagent" &&
    input.trigger !== "message" &&
    input.depth === 0
  );
}

/**
 * The agent's page for this run (made now if it was never needed before). `agentId` null is
 * Easel Agent. A person who can't open the page doesn't have its Memory put in front of them:
 * the agent still takes on the Personality, but the notes are left out of the prompt.
 *
 * Never throws: a page that can't be read costs the run its personality and memory, not the run.
 */
export async function loadRunPage(input: {
  ai: ResolvedAi;
  actor: AgentActor;
  agentId: string | null;
  trigger: AiRunTrigger;
  depth: number;
}): Promise<RunPage | null> {
  if (input.actor.role === "guest") return null;
  try {
    const ref = await agentPageFor(input.ai.workspaceId, input.agentId);
    if (!ref || ref.archived) return null;
    const [blocks, level] = await Promise.all([
      storedBlocks(ref.pageId),
      resolvePagePermission(input.actor.user, ref.pageId),
    ]);
    const memory = mayRemember(input);
    let audience: string | null = null;
    if (memory) {
      const who = await pageAudience(input.ai.workspaceId, ref.pageId);
      audience = describeAudience({
        everyone: who.allMembers,
        published: who.published,
        named: who.named,
      });
    }
    return {
      pageId: ref.pageId,
      memory,
      prompt: pageForPrompt(parseAgentPage(blocks), {
        audience,
        withIds: memory,
        includeMemory: atLeast(level, "view"),
      }),
    };
  } catch (error) {
    console.error("agent page not loaded", error);
    return null;
  }
}
