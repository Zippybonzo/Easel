import { index, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

export const comments = sqliteTable(
  "comments",
  {
    id: text("id").primaryKey(),
    pageId: text("page_id").notNull(),
    threadId: text("thread_id").notNull(),
    parentCommentId: text("parent_comment_id"),
    authorId: text("author_id").notNull(),
    bodyJson: json<any[]>("body_json").notNull(),
    blockId: text("block_id"),
    markId: text("mark_id"),
    resolved: bool("resolved").notNull().default(0),
    resolvedBy: text("resolved_by"),
    resolvedAt: text("resolved_at"),
    editedAt: text("edited_at"),
    deletedAt: text("deleted_at"),
    ...timestamps,
  },
  (t) => [
    index("comments_page_thread_idx").on(t.pageId, t.threadId),
    index("comments_page_created_idx").on(t.pageId, t.createdAt),
  ],
);

export const commentReactions = sqliteTable(
  "comment_reactions",
  {
    commentId: text("comment_id").notNull(),
    userId: text("user_id").notNull(),
    emoji: text("emoji").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.commentId, t.userId, t.emoji] })],
);
