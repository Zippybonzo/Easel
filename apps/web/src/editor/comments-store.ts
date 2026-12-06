"use client";

import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { commentBodyToInline, inlineToCommentBlocks } from "./comment-body";
import { takeComments } from "./comments-prefetch";

export type ThreadComment = {
  id: string;
  userId: string;
  createdAt: Date;
  updatedAt: Date;
  reactions: { emoji: string; userIds: string[] }[];
  metadata?: unknown;
  body: any;
};

export type Thread = {
  id: string;
  comments: ThreadComment[];
  resolved: boolean;
  resolvedUpdatedAt?: Date;
  resolvedBy?: string;
  createdAt: Date;
  updatedAt: Date;
  metadata?: unknown;
};

/** What the comments API says about a posted comment: who it mentions that can't open the page. */
export type PostedComment = { cantOpen?: string[]; canShare?: boolean };

/** Id and name of every person @-mentioned in a comment body, to name them in a notice. */
export function mentionedPeople(body: unknown): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const walk = (n: any) => {
    if (!n) return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === "mention" && n.props?.kind === "user" && n.props?.id)
      out.push({ id: n.props.id, name: String(n.props.label ?? "Someone") });
    if (n.content) walk(n.content);
  };
  walk(body);
  return out;
}

export class EaselThreadStore {
  private pageId: string;
  private userId: string;
  private cache = new Map<string, Thread>();
  private listeners = new Set<(threads: Map<string, Thread>) => void>();
  private loaded: Promise<Map<string, Thread>> | null = null;
  private onRemote = () => {
    this.load().catch(() => {});
  };
  anchorBlock: () => string | null = () => null;
  /** Told after a comment is posted, with whoever it mentions that can't open the page. */
  onPosted: ((posted: PostedComment, people: { id: string; name: string }[]) => void) | null = null;

  constructor(pageId: string, userId: string) {
    this.pageId = pageId;
    this.userId = userId;
  }

  async load(prefetched?: Promise<{ comments: any[] }> | null): Promise<Map<string, Thread>> {
    const res = await (prefetched ??
      apiGet<{ comments: any[] }>(`/api/pages/${this.pageId}/comments`));
    const threads = new Map<string, Thread>();
    for (const c of res.comments) {
      const existing = threads.get(c.threadId);
      const comment: ThreadComment = {
        id: c.id,
        userId: c.authorId,
        createdAt: new Date(c.createdAt),
        updatedAt: new Date(c.editedAt ?? c.createdAt),
        reactions: c.reactions.map((r: any) => ({ emoji: r.emoji, userIds: r.users })),
        body: inlineToCommentBlocks(c.body),
        metadata: { blockId: c.blockId, markId: c.markId },
      };
      if (existing) existing.comments.push(comment);
      else
        threads.set(c.threadId, {
          id: c.threadId,
          comments: [comment],
          resolved: c.resolved,
          resolvedBy: c.resolvedBy ?? undefined,
          createdAt: new Date(c.createdAt),
          updatedAt: new Date(c.createdAt),
        });
    }
    this.cache = threads;
    this.emit();
    return threads;
  }

  // Registers `listener` only -- it must NOT be called synchronously here.
  // BlockNote's CommentsPlugin subscribes from inside the BlockNoteEditor
  // constructor, before `editor._tiptapEditor` has been assigned, and its
  // listener calls `editor.transact()`. Calling back synchronously therefore
  // throws "undefined is not an object (evaluating 'this._tiptapEditor.state')"
  // and takes the whole editor down. BlockNote does its own initial pass via
  // `editor.onCreate` + `getThreads()`, and `load()` emits once the fetch
  // resolves, so no initial state is lost by deferring.
  ready(): Promise<Map<string, Thread>> {
    this.loaded ??= this.load(takeComments(this.pageId)).catch(() => this.cache);
    return this.loaded;
  }

  subscribe(listener: (threads: Map<string, Thread>) => void): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1 && typeof window !== "undefined")
      window.addEventListener("easel:comments-changed", this.onRemote);
    void this.ready();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size && typeof window !== "undefined")
        window.removeEventListener("easel:comments-changed", this.onRemote);
    };
  }

  release() {
    this.listeners.clear();
    if (typeof window !== "undefined")
      window.removeEventListener("easel:comments-changed", this.onRemote);
  }

  private emit() {
    for (const listener of this.listeners) listener(this.cache);
  }

  getThreads(): Map<string, Thread> {
    return this.cache;
  }

  async createThread(options: { initialComment: { body: any }; metadata?: any }): Promise<Thread> {
    const inline = commentBodyToInline(options.initialComment.body);
    const created = await apiPost<{ comment: any } & PostedComment>(
      `/api/pages/${this.pageId}/comments`,
      {
        body: inline,
        blockId: options.metadata?.blockId ?? this.anchorBlock(),
        markId: options.metadata?.markId ?? null,
      },
    );
    this.onPosted?.(created, mentionedPeople(inline));
    await this.load();
    return this.cache.get(created.comment.threadId)!;
  }

  async addComment(options: { comment: { body: any }; threadId: string }): Promise<ThreadComment> {
    const inline = commentBodyToInline(options.comment.body);
    const posted = await apiPost<PostedComment>(`/api/pages/${this.pageId}/comments`, {
      threadId: options.threadId,
      body: inline,
    });
    this.onPosted?.(posted, mentionedPeople(inline));
    await this.load();
    return this.cache.get(options.threadId)!.comments.slice(-1)[0]!;
  }

  async updateComment(options: { comment: { body: any }; threadId: string; commentId: string }) {
    await apiPatch(`/api/comments/${options.commentId}`, {
      body: commentBodyToInline(options.comment.body),
    });
    await this.load();
  }

  async deleteComment(options: { threadId: string; commentId: string }) {
    await apiDelete(`/api/comments/${options.commentId}`);
    await this.load();
  }

  async deleteThread(options: { threadId: string }) {
    const thread = this.cache.get(options.threadId);
    for (const comment of thread?.comments ?? []) await apiDelete(`/api/comments/${comment.id}`);
    await this.load();
  }

  async resolveThread(options: { threadId: string }) {
    await apiPost(`/api/comments/${options.threadId}/resolve`, {
      pageId: this.pageId,
      resolved: true,
    });
    await this.load();
  }

  async unresolveThread(options: { threadId: string }) {
    await apiPost(`/api/comments/${options.threadId}/resolve`, {
      pageId: this.pageId,
      resolved: false,
    });
    await this.load();
  }

  async addReaction(options: { threadId: string; commentId: string; emoji: string }) {
    await apiPost(`/api/comments/${options.commentId}/reactions`, { emoji: options.emoji });
    await this.load();
  }

  async deleteReaction(options: { threadId: string; commentId: string; emoji: string }) {
    await apiPost(`/api/comments/${options.commentId}/reactions`, { emoji: options.emoji });
    await this.load();
  }

  auth = {
    canAddComment: () => true,
    canDeleteComment: (comment: ThreadComment) => comment.userId === this.userId,
    canUpdateComment: (comment: ThreadComment) => comment.userId === this.userId,
    canDeleteThread: () => true,
    canResolveThread: () => true,
    canUnresolveThread: () => true,
    canAddReaction: () => true,
    canDeleteReaction: (_c: ThreadComment, emoji: string) => true,
  };
}
