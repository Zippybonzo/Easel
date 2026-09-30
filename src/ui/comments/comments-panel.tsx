"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import type { CommentDTO } from "@/server/db/queries/comments";
import { Check, MessageSquare, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkspace } from "../app/providers";
import { Button } from "../button";
import { Dialog, DialogContent, DialogFooter, DialogHeader } from "../dialog";
import { EmptyState } from "../empty-state";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { CommentRow } from "./comment-item";
import { Composer, type Member } from "./composer";
import { type ThreadFilter, filterThreads, groupThreads } from "./draft";

const FILTERS: { id: ThreadFilter; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
];

export function CommentsPanel({ pageId }: { pageId: string }) {
  const { user } = useWorkspace();
  const [comments, setComments] = useState<CommentDTO[] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [filter, setFilter] = useState<ThreadFilter>("open");
  const [pendingDelete, setPendingDelete] = useState<CommentDTO | null>(null);
  const { toast } = useToast();
  const moderator = user.role === "owner" || user.role === "admin";

  const load = useCallback(
    () =>
      apiGet<{ comments: CommentDTO[] }>(`/api/pages/${pageId}/comments`)
        .then((r) => setComments(r.comments))
        .catch(() => setComments((prev) => prev ?? [])),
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
    try {
      await fn();
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : failure);
    }
    await load();
  };

  useEffect(() => {
    if (!comments || !location.hash.startsWith("#comment-")) return;
    const id = location.hash.slice(9);
    const target = comments.find((c) => c.id === id);
    if (!target) return;
    if (target.resolved) setFilter("all");
    requestAnimationFrame(() => {
      const el = document.getElementById(`comment-${id}`);
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      el.classList.add("easel-comment-flash");
      setTimeout(() => el.classList.remove("easel-comment-flash"), 2000);
    });
  }, [comments]);

  const threads = useMemo(() => groupThreads(comments ?? []), [comments]);
  const list = useMemo(() => filterThreads(threads, filter), [threads, filter]);

  if (!comments)
    return (
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );

  const post = (body: any[], threadId?: string) =>
    apiPost(`/api/pages/${pageId}/comments`, { body, ...(threadId ? { threadId } : {}) });

  const copyLink = async (id: string) => {
    try {
      await navigator.clipboard.writeText(`${location.href.split("#")[0]}#comment-${id}`);
      toast("Link copied");
    } catch {
      toast("Could not copy the link");
    }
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
      <div className="flex gap-1 px-3 py-2">
        {FILTERS.map((f) => (
          <button
            type="button"
            key={f.id}
            onClick={() => setFilter(f.id)}
            aria-pressed={filter === f.id}
            className={cn(
              "easel-hover h-7 rounded-[6px] px-2.5 text-[13px] font-medium",
              filter === f.id
                ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="flex-1">
        {list.length ? (
          list.map((thread) => {
            const root = thread[0]!;
            return (
              <div
                key={root.threadId}
                className="mx-2 mb-1 rounded-[10px] px-2 py-1.5 transition-colors duration-100 hover:bg-[var(--bg-sidebar)]"
              >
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
                      await attempt(
                        () => apiPatch(`/api/comments/${c.id}`, { body }),
                        "Could not save the comment",
                      );
                    }}
                    onDelete={() =>
                      c.id === root.id
                        ? setPendingDelete(c)
                        : attempt(() => apiDelete(`/api/comments/${c.id}`), "Could not delete")
                    }
                    onCopyLink={() => copyLink(c.id)}
                  />
                ))}
                <div className="mt-1 flex items-start gap-2 pb-1 pl-8">
                  <Composer
                    className="flex-1"
                    members={members}
                    placeholder="Reply…"
                    onSubmit={(body) => attempt(() => post(body, root.threadId), "Could not reply")}
                  />
                  <Button
                    size="xs"
                    variant="subtle"
                    className="mt-0.5"
                    onClick={() =>
                      attempt(async () => {
                        await apiPost(`/api/comments/${root.id}/resolve`, {
                          pageId,
                          resolved: !root.resolved,
                        });
                        toast(root.resolved ? "Thread reopened" : "Thread resolved");
                      }, "Could not update the thread")
                    }
                  >
                    {root.resolved ? <RotateCcw size={13} /> : <Check size={13} />}
                    {root.resolved ? "Reopen" : "Resolve"}
                  </Button>
                </div>
              </div>
            );
          })
        ) : (
          <EmptyState
            compact
            icon={<MessageSquare size={18} />}
            title={empty}
            description="Select any text in the page to start a conversation about it."
          />
        )}
      </div>

      <div className="sticky bottom-0 bg-[var(--bg-primary)] p-3 pt-2">
        <Composer
          members={members}
          onSubmit={(body) => attempt(() => post(body), "Could not add the comment")}
        />
      </div>

      <Dialog open={!!pendingDelete} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <DialogContent maxWidth={400}>
          <DialogHeader
            title="Delete this thread?"
            description="The first comment and all of its replies will be deleted."
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="dangerFill"
              onClick={() => {
                const target = pendingDelete;
                setPendingDelete(null);
                if (target)
                  attempt(() => apiDelete(`/api/comments/${target.id}`), "Could not delete");
              }}
            >
              Delete thread
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
