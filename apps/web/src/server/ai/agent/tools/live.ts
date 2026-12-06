import { localCached } from "../../../cache/local";
import { first } from "../../../db/client";
import { createVersion } from "../../../db/queries/versions";
import { applyDocumentOps, clearAgentPresence } from "../../../durable-objects/client";
import type { BlockOp } from "../doc-ops";
import type { ToolContext } from "../types";

/**
 * Agent edits that read as a teammate typing. An edit goes to the page's Durable Object block
 * by block (in at most `MAX_REQUESTS` requests over about two seconds), with the agent's cursor
 * where it is writing, so anyone with the page open watches it land through normal sync. When
 * nobody has the page open, the first request says so and the rest goes in one request with no
 * cursor: pacing only costs object time when someone is there to see it.
 *
 * Every edit to an existing page is preceded, once per page per run, by a saved version, since
 * an agent's changes are in nobody's undo stack.
 */

const MAX_REQUESTS = 12;
const PACE_BUDGET_MS = 2000;
/** The AI violet as a hex colour: awareness colours travel as plain values, not tokens. */
export const AGENT_CURSOR_COLOR = "#6a46ee";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

type BlockLike = { id?: unknown };

/** One request's worth of ops for each step, chunking long block lists. */
export function paceOps(ops: BlockOp[], maxRequests = MAX_REQUESTS): BlockOp[][] {
  const blockCount = ops.reduce((n, op) => n + ("blocks" in op ? op.blocks.length : 0), 0);
  const perChunk = Math.max(1, Math.ceil(blockCount / Math.max(1, maxRequests - ops.length + 1)));
  const steps: BlockOp[][] = [];
  for (const op of ops) {
    if (!("blocks" in op) || op.blocks.length <= perChunk) {
      steps.push([op]);
      continue;
    }
    const chunks: unknown[][] = [];
    for (let i = 0; i < op.blocks.length; i += perChunk)
      chunks.push(op.blocks.slice(i, i + perChunk));
    steps.push([{ ...op, blocks: chunks[0]! } as BlockOp]);
    let after = (chunks[0]!.at(-1) as BlockLike | undefined)?.id;
    for (const chunk of chunks.slice(1)) {
      if (typeof after !== "string") {
        // Without an id to continue from, the rest rides along with the previous step.
        const previous = steps[steps.length - 1]!.at(-1) as { blocks: unknown[] };
        previous.blocks = [...previous.blocks, ...chunk];
        continue;
      }
      steps.push([{ op: "insert_after", blockId: after, blocks: chunk }]);
      after = (chunk.at(-1) as BlockLike | undefined)?.id;
    }
  }
  return steps;
}

async function agentName(ctx: ToolContext): Promise<string> {
  if (!ctx.agentId) return "Easel Agent";
  const agentId = ctx.agentId;
  return localCached(`ai:agent-name:${agentId}`, 60_000, async () => {
    const row = await first<{ name: string }>("SELECT name FROM ai_agents WHERE id = ?", [agentId]);
    return row?.name || "Agent";
  });
}

const versioned = new Map<string, Set<string>>();

/** Makes sure there is a version to go back to before this run's first edit of a page. */
export async function versionBeforeEdit(ctx: ToolContext, pageId: string): Promise<void> {
  let pages = versioned.get(ctx.runId);
  if (!pages) {
    if (versioned.size > 200) versioned.delete(versioned.keys().next().value as string);
    pages = new Set();
    versioned.set(ctx.runId, pages);
  }
  if (pages.has(pageId)) return;
  pages.add(pageId);
  await createVersion({
    pageId,
    actorId: ctx.actor.user.id,
    reason: "interval",
    skipIfUnchanged: true,
  }).catch((e) => console.error("version before agent edit failed", e));
}

export type LiveResult = { applied: number; missing: string[]; watching: boolean };

/**
 * Applies `ops` to the live page, paced with a cursor when someone is watching. `asAgent` records
 * the edit as the agent's own, with no person as its editor: for an agent's own page, where the
 * acting person is only whoever happened to start the run.
 */
export async function writeLive(
  ctx: ToolContext,
  pageId: string,
  ops: BlockOp[],
  options: { asAgent?: boolean } = {},
): Promise<LiveResult> {
  const actorId = options.asAgent ? null : ctx.actor.user.id;
  const steps = paceOps(ops);
  const presence = {
    id: `ai:${ctx.runId}`,
    name: await agentName(ctx),
    color: AGENT_CURSOR_COLOR,
    agentId: ctx.agentId,
  };
  const out: LiveResult = { applied: 0, missing: [], watching: false };
  const take = (r: { applied: number; missing: string[] }) => {
    out.applied += r.applied;
    out.missing.push(...r.missing);
  };
  const first = await applyDocumentOps(pageId, steps[0] ?? [], actorId, presence);
  take(first);
  out.watching = first.watching;
  const rest = steps.slice(1);
  try {
    if (!rest.length) return out;
    if (!first.watching) {
      take(await applyDocumentOps(pageId, rest.flat(), actorId, null));
      return out;
    }
    const gap = Math.max(60, Math.min(250, Math.floor(PACE_BUDGET_MS / rest.length)));
    for (const step of rest) {
      if (ctx.signal.aborted) break;
      await sleep(gap, ctx.signal);
      take(await applyDocumentOps(pageId, step, actorId, presence));
    }
    return out;
  } finally {
    if (out.watching) {
      // Leave the cursor at the last word for a beat, then take it off the page.
      await sleep(400, ctx.signal);
      await clearAgentPresence(pageId, presence.id).catch(() => {});
    }
  }
}
