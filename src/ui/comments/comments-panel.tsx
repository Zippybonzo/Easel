"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { prefersReducedMotion } from "@/lib/motion";
import type { CommentDTO } from "@/server/db/queries/comments";
import { Check, MessageSquare, RotateCcw } from "@/ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "../app/providers";
import { Button } from "../button";
import { EmptyState } from "../empty-state";
import { PanelError } from "../panel-error";
import { PersonRowsSkeleton } from "../skeleton";
import { useToast } from "../toast";
import { offerUndo } from "../undo";
import { CommentRow } from "./comment-item";
import {
  COMMENT_REQUEST_EVENT,
  type CommentRequest,
  blockQuote,
  revealAnchor,
  takePendingComment,
} from "./compose-request";
import { Composer, type Member } from "./composer";
import { type ThreadFilter, filterThreads, groupThreads } from "./draft";
import { type PostedComment, useMentionAccessNote } from "./mention-access";
import { ThreadSummary } from "./thread-summary";

/** The comment a `#comment-…` link points at, if the URL has one. */
const commentInUrl = () =>
  typeof location !== "undefined" && location.hash.startsWith("#comment-")
    ? location.hash.slice(9) || null
    : null;

/**
 * What the panel should bring into view once its comments are there: a comment from the URL, a
 * thread someone asked for (the editor's comment marks, the Inbox), or both. `fresh` is false
 * while a reload is on its way, so a reply that is newer than the list is waited for.
 */
type FocusTarget = { comment: string | null; thread: string | null; fresh: boolean };

const FILTERS: { id: ThreadFilter; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
];

export function CommentsPanel({ pageId }: { pageId: string }) {
  const { user } = useWorkspace();
  const [comments, setComments] = useState<CommentDTO[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const loadedRef = useRef(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [filter, setFilter] = useState<ThreadFilter>("open");
  const { toast } = useToast();
  const moderator = user.role === "owner" || user.role === "admin";
  const [compose, setCompose] = useState<{
    blockId: string | null;
    quote: string;
    nonce: number;
  } | null>(null);
  const [focus, setFocus] = useState<FocusTarget | null>(() => {
    const comment = commentInUrl();
    return comment ? { comment, thread: null, fresh: true } : null;
  });

  useEffect(() => {
    const handle = (request: CommentRequest | null) => {
      if (!request || request.pageId !== pageId) return;
      if (request.kind === "compose") {
        setCompose({ blockId: request.blockId, quote: request.quote, nonce: Date.now() });
        return;
      }
      // Opened from a link to one comment (the Inbox): look again, since a reply that just
      // arrived may be newer than the list on screen.
      const comment = commentInUrl();
      setFocus({ comment, thread: request.threadId, fresh: !comment });
      if (comment) window.dispatchEvent(new Event("easel:comments-changed"));
    };
    handle(takePendingComment(pageId));
    const listener = () => handle(takePendingComment(pageId));
    window.addEventListener(COMMENT_REQUEST_EVENT, listener);
    return () => window.removeEventListener(COMMENT_REQUEST_EVENT, listener);
  }, [pageId]);

  const load = useCallback(
    () =>
      apiGet<{ comments: CommentDTO[] }>(`/api/pages/${pageId}/comments`)
        .then((r) => {
          loadedRef.current = true;
          setLoadFailed(false);
          setComments(r.comments);
          setFocus((prev) => (prev && !prev.fresh ? { ...prev, fresh: true } : prev));
        })
        .catch(() => {
          if (!loadedRef.current) setLoadFailed(true);
          setFocus((prev) => (prev && !prev.fresh ? { ...prev, fresh: true } : prev));
        }),
    [pageId],
  );

  useEffect(() => {
    load();
    const handler = () => load();
    window.addEventListener("easel:comments-changed", handler);
    return () => window.removeEventListener("easel:comments-changed", handler);
  }, [load]);

  useEffect(() => {
    apiGet<{ users: Member[] }>("/api/members")
      .then((r) => setMembers(r.users))
      .catch(() => {});
  }, []);

  const attempt = async (fn: () => Promise<unknown>, failure: string) => {
    let ok = true;
    try {
      await fn();
    } catch (error) {
      ok = false;
      toast(error instanceof Error && error.message ? error.message : failure, { tone: "error" });
    }
    await load();
    return ok;
  };

  // The composer keeps its draft when this throws, so a failed send loses nothing typed.
  const send = async (fn: () => Promise<unknown>, failure: string) => {
    if (!(await attempt(fn, failure))) throw new Error(failure);
  };

  useEffect(() => {
    if (!comments || !focus) return;
    // A comment from the URL counts only if it is in the thread asked for (the URL can still
    // name an older comment when an editor mark asks for another thread).
    const comment = focus.comment
      ? comments.find(
          (c) => c.id === focus.comment && (!focus.thread || c.threadId === focus.thread),
        )
      : undefined;
    if (!comment && focus.comment && !focus.fresh) return;
    const thread = comment?.threadId ?? focus.thread;
    const root = thread ? comments.find((c) => c.threadId === thread) : undefined;
    if (!comment && !root) {
      // The comment was deleted (or the link is old): say so, rather than opening on nothing.
      if (focus.fresh) {
        setFocus(null);
        toast("That comment is no longer there");
      }
      return;
    }
    setFocus(null);
    if ((comment ?? root)!.resolved) setFilter("all");
    const id = comment ? `comment-${comment.id}` : `thread-${thread}`;
    // Arriving on a page with the link scrolls straight there; a request from the page you're
    // on glides, unless motion is reduced.
    const behavior: ScrollBehavior = focus.thread && !prefersReducedMotion() ? "smooth" : "auto";
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior });
      el.classList.add("easel-comment-flash");
      setTimeout(() => el.classList.remove("easel-comment-flash"), 2000);
    });
  }, [comments, focus, toast]);

  const noteAccess = useMentionAccessNote(pageId, members);
  const threads = useMemo(() => groupThreads(comments ?? []), [comments]);
  const list = useMemo(() => filterThreads(threads, filter), [threads, filter]);

  if (!comments && loadFailed)
    return (
      <PanelError
        title="Could not load comments"
        onRetry={() => {
          setLoadFailed(false);
          load();
        }}
      />
    );

  if (!comments) return <PersonRowsSkeleton rows={3} />;

  const post = (body: any[], threadId?: string, blockId?: string | null) =>
    apiPost<PostedComment>(`/api/pages/${pageId}/comments`, {
      body,
      ...(threadId ? { threadId } : {}),
      ...(blockId ? { blockId } : {}),
    }).then(noteAccess);

  const copyLink = async (id: string) => {
    try {
      await navigator.clipboard.writeText(`${location.href.split("#")[0]}#comment-${id}`);
      toast("Link copied");
    } catch {
      toast("Could not copy the link", { tone: "error" });
    }
  };

  // The thread moves at once (out of Open when resolved), and the toast can take it back.
  const setResolved = (root: CommentDTO, resolved: boolean) => {
    setComments((prev) =>
      prev ? prev.map((c) => (c.threadId === root.threadId ? { ...c, resolved } : c)) : prev,
    );
    return attempt(
      () => apiPost(`/api/comments/${root.id}/resolve`, { pageId, resolved }),
      "Could not update the thread",
    );
  };

  const toggleResolved = async (root: CommentDTO) => {
    const resolved = !root.resolved;
    if (!(await setResolved(root, resolved))) return;
    toast(resolved ? "Thread resolved" : "Thread reopened", {
      action: { label: "Undo", onClick: () => void setResolved(root, !resolved) },
    });
  };

  // Gone at once; the toast (or Ctrl+Z) brings it back, a thread with its replies.
  const remove = async (comment: CommentDTO, isRoot: boolean) => {
    const ok = await attempt(
      () => apiDelete(`/api/comments/${comment.id}`),
      isRoot ? "Could not delete the thread" : "Could not delete the comment",
    );
    if (!ok) return;
    offerUndo(toast, {
      done: isRoot ? "Thread deleted" : "Comment deleted",
      undo: () =>
        attempt(() => apiPost(`/api/comments/${comment.id}/restore`), "Couldn’t restore it"),
    });
  };

  const empty =
    filter === "open"
      ? threads.length
        ? "No open comments"
        : "No comments yet"
      : filter === "resolved"
        ? "No resolved comments"
        : "No comments yet";

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex gap-0.5 px-3 py-2">
        {FILTERS.map((f) => {
          const count = filterThreads(threads, f.id).length;
          return (
            <button
              type="button"
              key={f.id}
              onClick={() => setFilter(f.id)}
              aria-pressed={filter === f.id}
              className={cn(
                "easel-hover flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[14px]",
                filter === f.id
                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
              )}
            >
              {f.label}
              {count ? (
                <span className="text-[12px] font-normal tabular-nums text-[var(--text-secondary)]">
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {compose ? (
        <div className="mx-2 mb-2 rounded-[12px] bg-[var(--bg-sidebar)] p-2">
          {compose.quote ? (
            <div className="mb-1.5 line-clamp-2 border-l-2 border-[var(--color-text-orange)] pl-2 text-[13px] leading-[18px] text-[var(--text-secondary)]">
              {compose.quote}
            </div>
          ) : null}
          <Composer
            key={compose.nonce}
            autoFocus
            members={members}
            placeholder={compose.blockId ? "Comment on this block…" : "Add a comment…"}
            onCancel={() => setCompose(null)}
            onSubmit={async (body) => {
              await send(() => post(body, undefined, compose.blockId), "Could not add the comment");
              setCompose(null);
            }}
          />
        </div>
      ) : null}

      <div className="flex-1">
        {list.length ? (
          list.map((thread) => {
            const root = thread[0]!;
            const quote = blockQuote(root.blockId, root.threadId);
            return (
              <div
                key={root.threadId}
                id={`thread-${root.threadId}`}
                className="mx-2 mb-1 rounded-[12px] px-2 py-1.5 transition-colors hover:bg-[var(--bg-sidebar)] focus-within:bg-[var(--bg-sidebar)]"
              >
                {root.resolved ? (
                  <div className="mb-0.5 flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
                    <Check size={14} aria-hidden />
                    Resolved
                  </div>
                ) : null}
                {quote ? (
                  <button
                    type="button"
                    title="Show in page"
                    className="easel-hover mb-1 line-clamp-2 w-full border-l-2 border-[var(--color-text-orange)] pl-2 text-left text-[13px] leading-[18px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    onClick={() => revealAnchor(root.blockId, root.threadId)}
                  >
                    {quote}
                  </button>
                ) : null}
                <ThreadSummary pageId={pageId} thread={thread} />
                {thread.map((c) => (
                  <CommentRow
                    key={c.id}
                    comment={c}
                    meId={user.id}
                    canModerate={moderator}
                    canReact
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
                    onDelete={() => void remove(c, c.id === root.id)}
                    onCopyLink={() => copyLink(c.id)}
                    onToggleResolved={c.id === root.id ? () => toggleResolved(root) : undefined}
                  />
                ))}
                <div className="mt-1 flex items-start gap-1.5 pb-1 pl-8">
                  <Composer
                    className="min-w-0 flex-1"
                    members={members}
                    participants={thread.map((c) => c.authorId)}
                    placeholder="Reply…"
                    onSubmit={(body) => send(() => post(body, root.threadId), "Could not reply")}
                  />
                  <Button
                    size="xs"
                    variant="subtle"
                    className="mt-1"
                    onClick={() => toggleResolved(root)}
                  >
                    {root.resolved ? (
                      <RotateCcw size={14} aria-hidden />
                    ) : (
                      <Check size={14} aria-hidden />
                    )}
                    {root.resolved ? "Reopen" : "Resolve"}
                  </Button>
                </div>
              </div>
            );
          })
        ) : (
          <EmptyState
            compact
            icon={<MessageSquare size={16} />}
            title={empty}
            description={
              filter === "resolved"
                ? "Threads you resolve are kept here."
                : "Select any text in the page to start a conversation about it."
            }
          />
        )}
      </div>

      <div className="sticky bottom-0 bg-[var(--bg-primary)] p-3 pt-2">
        <Composer
          members={members}
          onSubmit={(body) => send(() => post(body), "Could not add the comment")}
        />
      </div>
    </div>
  );
}
