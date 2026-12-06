import { nowIso } from "@/lib/time";
import { localCached } from "../../cache/local";
import { all } from "../../db/client";
import { enqueue } from "../../queue/producer";
import { openRouterConfigured } from "../openrouter";
import { NAMES_CACHE_PREFIX } from "./events-cache";

/**
 * Naming an agent: in a comment, or in a page. One mention node shape for both
 * (`{ type: "mention", props: { kind: "agent", id, label } }`, with `"easel"` as Easel Agent's
 * id), one rule for who may use an agent, and, here, how a comment's mentions become queued runs.
 * This file stays light (no agent loop) because the comments code imports it.
 *
 * Loop safety is decided here and in the comment write: a comment an agent wrote (`agentId`)
 * never starts anyone, whatever it contains; an agent's reply has its mentions stripped; and a
 * run is only ever queued for the person who wrote the comment, as them.
 */

/** Easel Agent's id on a mention node and on a comment (`comments.agent_id`). */
export const EASEL_AGENT_ID = "easel";
export const EASEL_AGENT_NAME = "Easel Agent";
/** More than this in one comment is a pile-on, not a request. */
export const MAX_MENTIONS_PER_COMMENT = 3;
/** Mention runs one person may start in an hour (counted from `ai_runs` when they start). */
export const MENTION_RUNS_PER_HOUR = 20;

export type MentionTarget = {
  /** "easel", or a custom agent's id. */
  id: string;
  /** Named by a mention node (the person picked it), not only by its name written as text. */
  explicit: boolean;
};

export type DirectoryAgent = { id: string; name: string };

/** May this person use this custom agent? Workspace agents: anyone; private ones: their creator. */
export function agentUsableBy(
  row: { visibility: "workspace" | "private"; createdBy: string },
  userId: string,
): boolean {
  return row.visibility === "workspace" || row.createdBy === userId;
}

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

/** True when there is anything in the body that could name an agent. A walk, no I/O. */
export function mayNameAgent(body: unknown): boolean {
  let found = false;
  const walk = (n: any) => {
    if (found || !n) return;
    if (Array.isArray(n)) return void n.forEach(walk);
    if (n.type === "mention" && n.props?.kind === "agent") found = true;
    else if (typeof n.text === "string" && n.text.includes("@")) found = true;
    else if (n.content) walk(n.content);
  };
  walk(body);
  return found;
}

/**
 * The agents a comment names: mention nodes of kind "agent", and an agent's name written after
 * an @ at the start of a word. The longest name wins where one contains another ("@Kit Helper"
 * is not also "@Kit"). At most `MAX_MENTIONS_PER_COMMENT`, each once.
 */
export function mentionTargets(body: unknown, directory: DirectoryAgent[]): MentionTarget[] {
  const explicit: string[] = [];
  const text: string[] = [];
  const walk = (n: any) => {
    if (!n) return;
    if (Array.isArray(n)) return void n.forEach(walk);
    if (n.type === "mention") {
      if (n.props?.kind === "agent" && typeof n.props.id === "string" && n.props.id.length <= 64)
        explicit.push(n.props.id);
      text.push("\n");
      return;
    }
    if (typeof n.text === "string") text.push(n.text);
    if (n.content) walk(n.content);
  };
  walk(body);

  const found = new Map<string, MentionTarget>();
  for (const id of explicit) found.set(id, { id, explicit: true });

  const plain = text.join("").toLowerCase();
  if (plain.includes("@")) {
    const candidates = [
      { id: EASEL_AGENT_ID, name: EASEL_AGENT_NAME },
      ...directory.filter((a) => a.id !== EASEL_AGENT_ID),
    ]
      .map((a) => ({ id: a.id, name: a.name.replace(/\s+/g, " ").trim().toLowerCase() }))
      .filter((a) => a.name)
      .sort((a, b) => b.name.length - a.name.length);
    const taken: [number, number][] = [];
    for (const c of candidates) {
      const needle = `@${c.name}`;
      for (let at = plain.indexOf(needle); at !== -1; at = plain.indexOf(needle, at + 1)) {
        const end = at + needle.length;
        if (at > 0 && !/[\s(["'“‘]/.test(plain[at - 1]!)) continue;
        if (isWordChar(plain[end])) continue;
        if (taken.some(([a, b]) => at < b && end > a)) continue;
        taken.push([at, end]);
        if (!found.has(c.id)) found.set(c.id, { id: c.id, explicit: false });
      }
    }
  }
  return [...found.values()].slice(0, MAX_MENTIONS_PER_COMMENT);
}

/**
 * The enabled agents in a workspace, by name, for matching "@Name" written as text. Cached in
 * the isolate for a minute and cleared when an agent is saved, so a comment costs a Map read.
 */
export function agentDirectory(workspaceId: string): Promise<DirectoryAgent[]> {
  return localCached(`${NAMES_CACHE_PREFIX}${workspaceId}`, 60_000, () =>
    all<DirectoryAgent>(
      "SELECT id, name FROM ai_agents WHERE workspace_id = ? AND enabled = 1 AND archived = 0 LIMIT 200",
      [workspaceId],
    ),
  );
}

/**
 * Queues a run for every agent a new comment names. Called from the comment write, which never
 * waits for the run: this only reads the cached names and sends queue messages. It never throws.
 *
 * `previousBody` is the body before an edit: agents already named there are not asked again.
 * A comment an agent wrote (`agentId`) starts nothing.
 */
export async function emitCommentMentions(input: {
  workspaceId: string;
  pageId: string;
  commentId: string;
  threadId: string;
  authorId: string;
  agentId: string | null;
  body: unknown;
  previousBody?: unknown;
  runSuffix?: string;
}): Promise<number> {
  try {
    if (input.agentId) return 0;
    if (!openRouterConfigured()) return 0;
    if (!mayNameAgent(input.body)) return 0;
    const directory = await agentDirectory(input.workspaceId);
    const before = new Set(
      input.previousBody ? mentionTargets(input.previousBody, directory).map((t) => t.id) : [],
    );
    const targets = mentionTargets(input.body, directory).filter((t) => !before.has(t.id));
    for (const target of targets) {
      const runKey = `mention:${target.id}:${input.commentId}${input.runSuffix ? `:${input.runSuffix}` : ""}`;
      if (target.id === EASEL_AGENT_ID)
        await enqueue({
          type: "easel_mention",
          workspaceId: input.workspaceId,
          pageId: input.pageId,
          commentId: input.commentId,
          userId: input.authorId,
          explicit: target.explicit,
          runKey,
        });
      else
        await enqueue({
          type: "agent_run",
          agentId: target.id,
          workspaceId: input.workspaceId,
          source: "mention",
          runKey,
          explicit: target.explicit,
          userId: input.authorId,
          event: {
            type: "comment_mention",
            pageId: input.pageId,
            commentId: input.commentId,
            actorId: input.authorId,
            occurredAt: nowIso(),
          },
        });
    }
    return targets.length;
  } catch (error) {
    console.error("comment mentions failed", error);
    return 0;
  }
}
