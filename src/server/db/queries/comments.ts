import { badRequest, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { inlineToPlain } from "@/lib/rich-text";
import { nowIso } from "@/lib/time";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { EASEL_AGENT_ID, EASEL_AGENT_NAME, emitCommentMentions } from "../../ai/agents/mentions";
import { toSessionUser } from "../../auth/session";
import { canView, resolvePagePermission } from "../../permissions";
import { enqueue } from "../../queue/producer";
import { activeMemberIds } from "../../tenancy/workspaces";
import { all, db } from "../client";
import { chunked, placeholders } from "../in-list";
import { commentReactions, comments, users } from "../schema";
import { recordActivity } from "./activity";
import { workspaceOfPage } from "./lookup";

/** An agent as a comment shows it. `color` is the colour id of a custom agent's avatar, if it has one. */
export type CommentAgent = { id: string; name: string; icon: string | null; color: string | null };

export type CommentDTO = {
  id: string;
  pageId: string;
  threadId: string;
  parentCommentId: string | null;
  /** The person it was written by, or on behalf of (see `agent`). */
  authorId: string;
  author?: { id: string; name: string; avatarUrl: string | null };
  /** Set when an agent wrote it for `author`: Easel Agent or a custom agent. */
  agent: CommentAgent | null;
  body: any[];
  blockId: string | null;
  markId: string | null;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedAt: string | null;
  editedAt: string | null;
  createdAt: string;
  reactions: { emoji: string; users: string[]; names: string[] }[];
};

export const MAX_EMOJI_LENGTH = 16;

const ICON_COLOUR = /^art:[a-z]{2,20}:([a-z]{2,20})$/;

/** Who the agents behind a page's comments are. One read, and only when some comment has one. */
async function commentAgents(ids: string[]): Promise<Map<string, CommentAgent>> {
  const out = new Map<string, CommentAgent>();
  const custom = ids.filter((id) => id !== EASEL_AGENT_ID);
  if (ids.includes(EASEL_AGENT_ID))
    out.set(EASEL_AGENT_ID, {
      id: EASEL_AGENT_ID,
      name: EASEL_AGENT_NAME,
      icon: null,
      color: null,
    });
  for (const slice of chunked(custom, 89)) {
    const found = await all<{ id: string; name: string; icon: string | null }>(
      `SELECT id, name, icon FROM ai_agents WHERE id IN (${placeholders(slice)})`,
      slice,
    );
    for (const a of found)
      out.set(a.id, {
        id: a.id,
        name: a.name,
        icon: a.icon,
        color: ICON_COLOUR.exec(a.icon ?? "")?.[1] ?? null,
      });
  }
  // An agent that has since been deleted still wrote what it wrote.
  for (const id of custom)
    if (!out.has(id)) out.set(id, { id, name: "Agent", icon: null, color: null });
  return out;
}

export async function listComments(pageId: string): Promise<CommentDTO[]> {
  const rows = await all<any>(
    `SELECT c.*, u.username, u.global_name, u.avatar_url FROM comments c
     LEFT JOIN users u ON u.id = c.author_id
     WHERE c.page_id = ? AND c.deleted_at IS NULL ORDER BY c.created_at ASC`,
    [pageId],
  );
  const reactionRows = await all<{
    comment_id: string;
    user_id: string;
    emoji: string;
    username: string | null;
    global_name: string | null;
  }>(
    `SELECT r.comment_id, r.user_id, r.emoji, u.username, u.global_name
     FROM comment_reactions r
     JOIN comments c ON c.id = r.comment_id
     LEFT JOIN users u ON u.id = r.user_id
     WHERE c.page_id = ? AND c.deleted_at IS NULL ORDER BY r.created_at ASC`,
    [pageId],
  );
  const byComment = new Map<string, Map<string, { users: string[]; names: string[] }>>();
  for (const r of reactionRows) {
    const m = byComment.get(r.comment_id) ?? new Map();
    const entry = m.get(r.emoji) ?? { users: [], names: [] };
    entry.users.push(r.user_id);
    entry.names.push(r.global_name || r.username || "Unknown");
    m.set(r.emoji, entry);
    byComment.set(r.comment_id, m);
  }
  const agentIds = [...new Set(rows.map((r) => r.agent_id as string | null).filter(Boolean))];
  const agents = agentIds.length
    ? await commentAgents(agentIds as string[])
    : new Map<string, CommentAgent>();
  return rows.map((r) => ({
    id: r.id,
    pageId: r.page_id,
    threadId: r.thread_id,
    parentCommentId: r.parent_comment_id,
    authorId: r.author_id,
    author: { id: r.author_id, name: r.global_name || r.username, avatarUrl: r.avatar_url },
    agent: r.agent_id ? (agents.get(r.agent_id) ?? null) : null,
    body: r.body_json ? JSON.parse(r.body_json) : [],
    blockId: r.block_id,
    markId: r.mark_id,
    resolved: !!r.resolved,
    resolvedBy: r.resolved_by,
    resolvedAt: r.resolved_at,
    editedAt: r.edited_at,
    createdAt: r.created_at,
    reactions: [...(byComment.get(r.id) ?? new Map())].map(([emoji, entry]) => ({
      emoji,
      ...entry,
    })),
  }));
}

export async function createComment(input: {
  pageId: string;
  threadId?: string;
  parentCommentId?: string | null;
  authorId: string;
  body: any[];
  blockId?: string | null;
  markId?: string | null;
  /**
   * An agent wrote this for `authorId` ("easel" or a custom agent's id). The comment is still
   * theirs (they answer for it and can delete it), and it never starts another agent.
   */
  agentId?: string | null;
}): Promise<CommentDTO> {
  const workspaceId = await workspaceOfPage(input.pageId);
  if (!workspaceId) throw notFound("Page not found");
  const mentions = collectMentions(input.body);
  const people = await requireMentionable(workspaceId, input.body);
  const id = newId();
  const now = nowIso();
  const threadId = input.threadId ?? id;
  await db()
    .insert(comments)
    .values({
      id,
      pageId: input.pageId,
      threadId,
      parentCommentId: input.parentCommentId ?? null,
      authorId: input.authorId,
      agentId: input.agentId ?? null,
      bodyJson: input.body,
      blockId: input.blockId ?? null,
      markId: input.markId ?? null,
      resolved: 0,
      createdAt: now,
      updatedAt: now,
    });
  await recordActivity({
    actorId: input.authorId,
    pageId: input.pageId,
    kind: "comment.created",
    payload: {
      commentId: id,
      threadId,
      snippet: inlineToPlain(input.body).slice(0, 140),
      ...(input.agentId ? { agentId: input.agentId } : {}),
    },
  });
  // An agent named in the comment answers it. Queued, so writing a comment never waits for it,
  // and never for a comment an agent wrote itself (see `emitCommentMentions`).
  await emitCommentMentions({
    workspaceId,
    pageId: input.pageId,
    commentId: id,
    threadId,
    authorId: input.authorId,
    agentId: input.agentId ?? null,
    body: input.body,
  });

  const viewers = await usersWhoCanView(
    input.pageId,
    mentions.filter((userId) => userId !== input.authorId && people.has(userId)),
  );
  for (const userId of mentions)
    if (userId !== input.authorId && viewers.has(userId))
      await enqueue({
        type: "notify",
        userId,
        kind: "mention",
        pageId: input.pageId,
        actorId: input.authorId,
        payload: { commentId: id, threadId, snippet: inlineToPlain(input.body).slice(0, 140) },
      });

  const participants = await all<{ author_id: string }>(
    "SELECT DISTINCT author_id FROM comments WHERE page_id = ? AND thread_id = ? AND author_id <> ?",
    [input.pageId, threadId, input.authorId],
  );
  const members = await activeMemberIds(
    workspaceId,
    participants.map((p) => p.author_id),
  );
  // A thread's earlier participants who have since lost access to the page hear nothing.
  const replyViewers = await usersWhoCanView(
    input.pageId,
    participants.map((p) => p.author_id).filter((id) => members.has(id)),
  );
  for (const p of participants)
    if (
      !mentions.includes(p.author_id) &&
      members.has(p.author_id) &&
      replyViewers.has(p.author_id)
    )
      await enqueue({
        type: "notify",
        userId: p.author_id,
        kind: "comment_reply",
        pageId: input.pageId,
        actorId: input.authorId,
        payload: { commentId: id, threadId, snippet: inlineToPlain(input.body).slice(0, 140) },
      });

  const created = (await listComments(input.pageId)).find((c) => c.id === id);
  if (!created) throw notFound("Comment not found");
  return created;
}

export async function usersWhoCanView(pageId: string, userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const slice of chunked([...new Set(userIds)], 89)) {
    const rows = await db().select().from(users).where(inArray(users.id, slice));
    for (const row of rows) {
      const level = await resolvePagePermission(toSessionUser(row), pageId);
      if (canView(level)) out.add(row.id);
    }
  }
  return out;
}

export function collectMentions(body: unknown, kind: "user" | "page" = "user"): string[] {
  const out: string[] = [];
  const walk = (n: any) => {
    if (!n) return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === "mention" && n.props?.kind === kind && n.props?.id) out.push(n.props.id);
    if (n.content) walk(n.content);
  };
  walk(body);
  return [...new Set(out)];
}

async function requireMentionable(
  workspaceId: string,
  body: unknown,
  previous?: unknown,
): Promise<Set<string>> {
  const known = new Set([...collectMentions(previous), ...collectMentions(previous, "page")]);
  const users = collectMentions(body).filter((id) => !known.has(id));
  const people = await activeMemberIds(workspaceId, users);
  if (users.some((id) => !people.has(id)))
    throw badRequest("You can only mention people who are members of this workspace");
  const linked = collectMentions(body, "page").filter((id) => !known.has(id));
  let found = 0;
  for (const slice of chunked(linked, 89)) {
    const rows = await all<{ n: number }>(
      `SELECT COUNT(*) AS n FROM pages WHERE workspace_id = ? AND id IN (${placeholders(slice)})`,
      [workspaceId, ...slice],
    );
    found += rows[0]?.n ?? 0;
  }
  if (found !== linked.length)
    throw badRequest("You can only mention pages that are in this workspace");
  return people;
}

export async function updateComment(
  commentId: string,
  body: any[],
  actorId: string,
): Promise<void> {
  const existing = await db().query.comments.findFirst({
    where: and(eq(comments.id, commentId), isNull(comments.deletedAt)),
  });
  if (!existing) throw notFound("Comment not found");
  if (existing.authorId !== actorId) throw forbidden("You can only edit your own comments");
  // What an agent wrote is not edited into something that sounds like the person (or into a
  // mention that wakes another agent). They can delete it.
  if (existing.agentId) throw forbidden("You can’t edit what an agent wrote");
  const workspaceId = await workspaceOfPage(existing.pageId);
  if (!workspaceId) throw notFound("Comment not found");
  const people = await requireMentionable(workspaceId, body, existing.bodyJson);
  const now = nowIso();
  await db()
    .update(comments)
    .set({ bodyJson: body, editedAt: now, updatedAt: now })
    .where(eq(comments.id, commentId));
  // An agent added by editing answers, just as if it had been there from the start.
  await emitCommentMentions({
    workspaceId,
    pageId: existing.pageId,
    commentId,
    threadId: existing.threadId,
    authorId: actorId,
    agentId: null,
    body,
    previousBody: existing.bodyJson,
    runSuffix: now,
  });
  const known = new Set(collectMentions(existing.bodyJson));
  const added = collectMentions(body).filter(
    (userId) => !known.has(userId) && userId !== actorId && people.has(userId),
  );
  const viewers = await usersWhoCanView(existing.pageId, added);
  for (const userId of added)
    if (viewers.has(userId))
      await enqueue({
        type: "notify",
        userId,
        kind: "mention",
        pageId: existing.pageId,
        actorId,
        payload: {
          commentId,
          threadId: existing.threadId,
          snippet: inlineToPlain(body).slice(0, 140),
        },
      });
}

export async function deleteComment(
  commentId: string,
): Promise<{ threadDeleted: boolean; pageId: string }> {
  const existing = await db().query.comments.findFirst({
    where: and(eq(comments.id, commentId), isNull(comments.deletedAt)),
  });
  if (!existing) throw notFound("Comment not found");
  const now = nowIso();
  const isRoot = existing.id === existing.threadId;
  await db()
    .update(comments)
    .set({ deletedAt: now, updatedAt: now })
    .where(
      isRoot
        ? and(
            eq(comments.pageId, existing.pageId),
            eq(comments.threadId, existing.threadId),
            isNull(comments.deletedAt),
          )
        : eq(comments.id, commentId),
    );
  return { threadDeleted: isRoot, pageId: existing.pageId };
}

/**
 * Undo for `deleteComment`: brings back exactly what that delete stamped (the comment, or a
 * thread's comments with the root's `deleted_at`), so replies deleted earlier stay deleted.
 * Only within a day of the delete; after that it is treated as gone.
 */
export async function restoreComment(
  commentId: string,
): Promise<{ pageId: string; restored: number }> {
  const existing = await db().query.comments.findFirst({ where: eq(comments.id, commentId) });
  if (!existing?.deletedAt) throw notFound("Comment not found");
  if (Date.now() - Date.parse(existing.deletedAt) > RESTORE_WINDOW_MS)
    throw notFound("This comment can no longer be restored");
  if (existing.id !== existing.threadId) {
    const root = await db().query.comments.findFirst({
      where: eq(comments.id, existing.threadId),
    });
    if (!root || root.deletedAt) throw notFound("The thread this was in was deleted");
  }
  const isRoot = existing.id === existing.threadId;
  const now = nowIso();
  const result = await db()
    .update(comments)
    .set({ deletedAt: null, updatedAt: now })
    .where(
      isRoot
        ? and(
            eq(comments.pageId, existing.pageId),
            eq(comments.threadId, existing.threadId),
            eq(comments.deletedAt, existing.deletedAt),
          )
        : eq(comments.id, commentId),
    );
  return { pageId: existing.pageId, restored: (result as any)?.meta?.changes ?? 1 };
}

const RESTORE_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function resolveThread(
  pageId: string,
  threadId: string,
  actorId: string,
  resolved: boolean,
): Promise<void> {
  const now = nowIso();
  await db()
    .update(comments)
    .set({
      resolved: resolved ? 1 : 0,
      resolvedBy: resolved ? actorId : null,
      resolvedAt: resolved ? now : null,
      updatedAt: now,
    })
    .where(and(eq(comments.pageId, pageId), eq(comments.threadId, threadId)));
  await recordActivity({
    actorId,
    pageId,
    kind: "comment.resolved",
    payload: { threadId, resolved },
  });
}

export async function toggleReaction(
  commentId: string,
  userId: string,
  emoji: string,
): Promise<boolean> {
  if (!emoji || emoji.length > MAX_EMOJI_LENGTH) throw badRequest("Invalid emoji");
  const existing = await db().query.commentReactions.findFirst({
    where: and(
      eq(commentReactions.commentId, commentId),
      eq(commentReactions.userId, userId),
      eq(commentReactions.emoji, emoji),
    ),
  });
  if (existing) {
    await db()
      .delete(commentReactions)
      .where(
        and(
          eq(commentReactions.commentId, commentId),
          eq(commentReactions.userId, userId),
          eq(commentReactions.emoji, emoji),
        ),
      );
    return false;
  }
  await db().insert(commentReactions).values({ commentId, userId, emoji, createdAt: nowIso() });
  return true;
}

export async function openThreadCount(pageId: string): Promise<number> {
  const rows = await all<{ n: number }>(
    "SELECT COUNT(DISTINCT thread_id) AS n FROM comments WHERE page_id = ? AND resolved = 0 AND deleted_at IS NULL",
    [pageId],
  );
  return rows[0]?.n ?? 0;
}

export { comments, isNull, asc };
