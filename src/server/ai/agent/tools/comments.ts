import { draftToBody } from "@/ui/comments/draft";
import { all, first } from "../../../db/client";
import { createComment, usersWhoCanView } from "../../../db/queries/comments";
import { broadcastToPage } from "../../../durable-objects/client";
import { EASEL_AGENT_ID } from "../../agents/mentions";
import type { AgentTool } from "../types";
import { ToolError, canReachPage, iconText, pageUrl, requirePageAccess } from "./access";
import { cleanBlockId, flattenBlocks, pageBlocks } from "./content";

/**
 * Leaving a comment on a page. Commenting is how an agent reviews a page without editing it, so
 * the tool exists whenever the agent may edit pages or may only propose changes. It goes through
 * `createComment`, the function the comments API calls, so the comment is stored, announced to
 * the page and notified exactly as one the person typed would be: mentions reach the people
 * named (if they can open the page), and earlier participants in a thread hear about a reply.
 */

const MAX_COMMENT = 2000;
/** More than this in one run is a review that should have been a page or a summary. */
const MAX_PER_RUN = 12;

const posted = new Map<string, number>();
function countComment(runId: string): number {
  if (posted.size > 200) posted.delete(posted.keys().next().value as string);
  const n = (posted.get(runId) ?? 0) + 1;
  posted.set(runId, n);
  return n;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

type Member = { id: string; username: string; global_name: string | null };

/**
 * The people `@Name` in `text` points at: active members of the workspace whose full name or
 * username follows an @ that starts a word. `label` is spelled as it is in the text, which is
 * what turns the words into a mention.
 */
async function mentionsIn(
  workspaceId: string,
  text: string,
): Promise<{ id: string; label: string; name: string }[]> {
  const starts = new Set<string>();
  for (const m of text.matchAll(/(?:^|\s)@([\p{L}\p{N}_]+)/gu))
    if (starts.size < 8) starts.add(m[1]!.toLowerCase());
  const found = new Map<string, { id: string; label: string; name: string }>();
  for (const start of starts) {
    const like = `${escapeLike(start)}%`;
    const members = await all<Member>(
      `SELECT u.id, u.username, u.global_name FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ? AND m.status = 'active'
         AND (lower(u.username) LIKE ? ESCAPE '\\' OR lower(u.global_name) LIKE ? ESCAPE '\\')
       LIMIT 10`,
      [workspaceId, like, like],
    );
    for (const member of members)
      for (const name of [member.global_name, member.username]) {
        if (!name) continue;
        const at = text.toLowerCase().indexOf(`@${name.toLowerCase()}`);
        if (at === -1) continue;
        const after = text[at + 1 + name.length];
        if (after !== undefined && /[\p{L}\p{N}_]/u.test(after)) continue;
        if (at > 0 && !/\s/.test(text[at - 1]!)) continue;
        const label = text.slice(at + 1, at + 1 + name.length);
        found.set(label, { id: member.id, label, name: member.global_name || member.username });
        break;
      }
  }
  return [...found.values()];
}

export const addCommentTool: AgentTool = {
  name: "add_comment",
  defer: true,
  group: "Pages",
  summary: "Comment on a page or block, to review or give feedback without editing",
  description:
    "Leaves a comment on a page, shown as written by you for the person you act for: notes, questions or review feedback they and others can see and reply to. Pass block_id to attach it to a block (from read_page with block_ids) or thread_id (from read_comments) to reply. Write @Name to mention someone. Doesn’t change the page.",
  parameters: {
    type: "object",
    properties: {
      page_id: { type: "string" },
      text: { type: "string", description: "The comment, plain text." },
      block_id: { type: "string", description: "Attach the comment to this block." },
      thread_id: { type: "string", description: "Reply in this thread instead." },
    },
    required: ["page_id", "text"],
    additionalProperties: false,
  },
  kind: "write",
  label: () => "Leaving a comment",
  async run(args, ctx) {
    const text = (typeof args.text === "string" ? args.text : "").trim().slice(0, MAX_COMMENT);
    if (!text) throw new ToolError("Write the comment.");
    const { page } = await requirePageAccess(ctx, args.page_id, "comment");

    let threadId: string | undefined;
    const wantedThread = cleanBlockId(args.thread_id);
    if (wantedThread) {
      const root = await first(
        "SELECT 1 AS ok FROM comments WHERE id = ? AND thread_id = ? AND page_id = ? AND deleted_at IS NULL",
        [wantedThread, wantedThread, page.id],
      );
      if (!root)
        throw new ToolError(
          `No comment thread ${wantedThread} on “${page.title}”. Use a thread id from read_comments.`,
        );
      threadId = wantedThread;
    }
    let blockId: string | null = null;
    const wantedBlock = threadId ? null : cleanBlockId(args.block_id);
    if (wantedBlock) {
      const blocks = flattenBlocks(
        await pageBlocks(page.id, ctx.actor.user, ctx.workspaceId, (id) => canReachPage(ctx, id)),
      );
      if (!blocks.has(wantedBlock))
        throw new ToolError(
          `That block isn’t on “${page.title}”. Read the page with block_ids for current ids, or leave out block_id to comment on the page.`,
        );
      blockId = wantedBlock;
    }

    if (countComment(ctx.runId) > MAX_PER_RUN)
      throw new ToolError(
        `That’s ${MAX_PER_RUN} comments in one go. Put the rest in your reply, or in a page.`,
      );
    const mentions = await mentionsIn(ctx.workspaceId, text);
    const comment = await createComment({
      pageId: page.id,
      ...(threadId ? { threadId } : {}),
      authorId: ctx.actor.user.id,
      // Shown as the agent that wrote it, on behalf of the person it acts for. A comment an
      // agent wrote never wakes another agent, whatever it names.
      agentId: ctx.agentId ?? EASEL_AGENT_ID,
      body: draftToBody({
        text,
        mentions: mentions.map(({ id, label }) => ({ id, label })),
      }),
      blockId,
    });
    await broadcastToPage(page.id, "comments_changed").catch(() => {});
    // People can be named without being told: someone who can’t open the page gets no notification.
    const viewers = mentions.length
      ? await usersWhoCanView(
          page.id,
          mentions.map((m) => m.id),
        )
      : new Set<string>();
    const cantOpen = mentions.filter((m) => !viewers.has(m.id)).map((m) => m.name);
    ctx.emit({
      t: "artifact",
      kind: "page",
      id: page.id,
      title: page.title,
      icon: iconText(page.icon),
      url: pageUrl(page.id),
    });
    return {
      content: JSON.stringify({
        commented_on: page.title,
        thread: comment.threadId,
        ...(threadId ? { reply: true } : {}),
        ...(blockId ? { anchored_to: blockId } : {}),
        ...(mentions.length
          ? { mentioned: mentions.filter((m) => viewers.has(m.id)).map((m) => m.name) }
          : {}),
        ...(cantOpen.length
          ? { not_notified: `${cantOpen.join(", ")} can’t open this page, so they weren’t told` }
          : {}),
      }),
      detail: `${threadId ? "Replied on" : "Commented on"} “${page.title.length > 40 ? `${page.title.slice(0, 38)}…` : page.title}”`,
    };
  },
};
