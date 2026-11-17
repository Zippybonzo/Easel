"use client";

import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import type { CommentDTO } from "@/server/db/queries/comments";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkspace } from "../app/providers";
import { Avatar } from "../avatar";
import { useToast } from "../toast";
import { offerUndo } from "../undo";
import { CommentRow } from "./comment-item";
import { Composer, type Member } from "./composer";
import { groupThreads } from "./draft";
import { type PostedComment, useMentionAccessNote } from "./mention-access";
import { ThreadSummary } from "./thread-summary";

/**
 * Comments on the page as a whole (not on a block), shown inline as part of a database row's
 * layout. Resolved threads and block comments stay in the comments panel.
 */
export function PageDiscussion({ pageId, readOnly }: { pageId: string; readOnly?: boolean }) {
  const { user } = useWorkspace();
  const { toast } = useToast();
  const [comments, setComments] = useState<CommentDTO[] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const noteAccess = useMentionAccessNote(pageId, members);
  const moderator = user.role === "owner" || user.role === "admin";

  const load = useCallback(
    () =>
      apiGet<{ comments: CommentDTO[] }>(`/api/pages/${pageId}/comments`)
        .then((r) => setComments(r.comments))
        .catch(() => setComments((prev) => prev ?? [])),
    [pageId],
  );

  useEffect(() => {
    void load();
    const handler = () => void load();
    window.addEventListener("easel:comments-changed", handler);
    return () => window.removeEventListener("easel:comments-changed", handler);
  }, [load]);

  useEffect(() => {
    apiGet<{ users: Member[] }>("/api/members")
      .then((r) => setMembers(r.users))
      .catch(() => {});
  }, []);

  const threads = useMemo(
    () =>
      groupThreads(comments ?? []).filter((t) => {
        const root = t[0]!;
        return !root.blockId && !root.resolved;
      }),
    [comments],
  );

  const attempt = async (fn: () => Promise<unknown>, failure: string) => {
    let ok = true;
    try {
      await fn();
    } catch (error) {
      ok = false;
      toast(error instanceof Error && error.message ? error.message : failure, { tone: "error" });
    }
    await load();
    window.dispatchEvent(new Event("easel:comments-changed"));
    return ok;
  };
  // The composer keeps its draft when this throws, so a failed send loses nothing typed.
  const send = async (fn: () => Promise<unknown>, failure: string) => {
    if (!(await attempt(fn, failure))) throw new Error(failure);
  };
  // A resolved thread leaves the page; the toast brings it back.
  const setResolved = (rootId: string, resolved: boolean) =>
    attempt(
      () => apiPost(`/api/comments/${rootId}/resolve`, { pageId, resolved }),
      resolved ? "Could not resolve the thread" : "Could not reopen the thread",
    );
  const resolve = async (rootId: string) => {
    if (!(await setResolved(rootId, true))) return;
    toast("Thread resolved", {
      action: { label: "Undo", onClick: () => void setResolved(rootId, false) },
    });
  };
  const post = (body: any[], threadId?: string) =>
    apiPost<PostedComment>(`/api/pages/${pageId}/comments`, {
      body,
      ...(threadId ? { threadId } : {}),
    }).then(noteAccess);

  return (
    <section aria-label="Comments" className="mt-2">
      <h3 className="mb-2 px-1.5 text-[14px] font-semibold text-[var(--text-secondary)]">
        Comments
      </h3>
      {threads.map((thread) => {
        const root = thread[0]!;
        return (
          <div key={root.threadId} className="mb-2 px-1.5 py-1">
            <ThreadSummary pageId={pageId} thread={thread} />
            {thread.map((c) => (
              <CommentRow
                key={c.id}
                comment={c}
                meId={user.id}
                canModerate={moderator}
                canReact={!readOnly}
                members={members}
                isRoot={c.id === root.id}
                onReact={(emoji) =>
                  attempt(
                    () => apiPost(`/api/comments/${c.id}/reactions`, { emoji }),
                    "Could not react",
                  )
                }
                onEdit={async (body) => {
                  await send(
                    () => apiPatch(`/api/comments/${c.id}`, { body }),
                    "Could not save the comment",
                  );
                }}
                onDelete={async () => {
                  // Gone at once; the toast (or Ctrl+Z) brings it back with its replies.
                  const isRoot = c.id === root.id;
                  const ok = await attempt(
                    () => apiDelete(`/api/comments/${c.id}`),
                    isRoot ? "Could not delete the thread" : "Could not delete the comment",
                  );
                  if (!ok) return;
                  offerUndo(toast, {
                    done: isRoot ? "Thread deleted" : "Comment deleted",
                    undo: () =>
                      attempt(
                        () => apiPost(`/api/comments/${c.id}/restore`),
                        "Couldn’t restore it",
                      ),
                  });
                }}
                onCopyLink={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      `${location.href.split("#")[0]}#comment-${c.id}`,
                    );
                    toast("Link copied");
                  } catch {
                    toast("Could not copy the link", { tone: "error" });
                  }
                }}
                onToggleResolved={c.id === root.id ? () => void resolve(root.id) : undefined}
              />
            ))}
            {readOnly ? null : (
              <div className="mt-1 pl-8">
                <Composer
                  members={members}
                  participants={thread.map((c) => c.authorId)}
                  placeholder="Reply…"
                  onSubmit={(body) => send(() => post(body, root.threadId), "Could not reply")}
                />
              </div>
            )}
          </div>
        );
      })}
      {readOnly ? null : (
        <div className="flex items-start gap-2 border-b border-[var(--border)] px-1.5 pb-3">
          <Avatar
            name={user.name}
            src={user.avatarUrl}
            userId={user.id}
            size={24}
            className="mt-1"
          />
          <Composer
            className="min-w-0 flex-1"
            members={members}
            onSubmit={(body) => send(() => post(body), "Could not add the comment")}
          />
        </div>
      )}
    </section>
  );
}
