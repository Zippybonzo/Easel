"use client";

import { apiGet } from "@/lib/fetcher";
import { inlineToPlain } from "@/lib/rich-text";
import type { CommentDTO } from "@/server/db/queries/comments";
import { MessageSquarePlus } from "@/ui/icons";
import { useEffect, useState } from "react";
import { Avatar } from "../../avatar";
import { requestComment } from "../../comments/compose-request";
import { groupThreads } from "../../comments/draft";
import { Timestamp } from "../../comments/timestamp";
import { useShell } from "../shell";

const SHOWN = 3;

const plain = (body: unknown[]) =>
  body
    .map((block: any) => inlineToPlain(block?.content))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

/** Open page-level comments, shown under the title the way Notion pins a page discussion. */
export function PageDiscussion({ pageId, canComment }: { pageId: string; canComment: boolean }) {
  const { openPanel } = useShell();
  const [threads, setThreads] = useState<CommentDTO[][] | null>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      apiGet<{ comments: CommentDTO[] }>(`/api/pages/${pageId}/comments`)
        .then((r) => {
          if (!live) return;
          setThreads(groupThreads(r.comments).filter((t) => !t[0]!.blockId && !t[0]!.resolved));
        })
        .catch(() => live && setThreads([]));
    void load();
    const reload = () => void load();
    window.addEventListener("easel:comments-changed", reload);
    return () => {
      live = false;
      window.removeEventListener("easel:comments-changed", reload);
    };
  }, [pageId]);

  if (!threads) return null;
  if (!threads.length && !canComment) return null;

  const compose = () => {
    openPanel("comments");
    requestComment({ kind: "compose", pageId, blockId: null, quote: "" });
  };

  return (
    <section aria-label="Comments" className="easel-page-discussion mb-4">
      {threads.slice(0, SHOWN).map((thread) => {
        const root = thread[0]!;
        const replies = thread.length - 1;
        return (
          <button
            key={root.threadId}
            type="button"
            onClick={() => {
              openPanel("comments");
              requestComment({ kind: "focus", pageId, threadId: root.threadId });
            }}
            className="easel-hover -mx-1.5 flex w-[calc(100%+12px)] items-start gap-2 rounded-[8px] px-1.5 py-1.5 text-left hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
          >
            <Avatar
              name={root.author?.name ?? "Someone"}
              src={root.author?.avatarUrl}
              userId={root.authorId}
              size={22}
            />
            <span className="min-w-0 flex-1 text-[14px] leading-[22px]">
              <span className="mr-1.5 font-medium text-[var(--text-primary)]">
                {root.author?.name ?? "Someone"}
              </span>
              <Timestamp iso={root.createdAt} className="text-[12px] text-[var(--text-tertiary)]" />
              <span className="line-clamp-2 text-[var(--text-primary)]">{plain(root.body)}</span>
              {replies ? (
                <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                  {replies} {replies === 1 ? "reply" : "replies"}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
      {threads.length > SHOWN ? (
        <button
          type="button"
          onClick={() => openPanel("comments")}
          className="easel-hover -mx-1.5 flex h-7 items-center rounded-[8px] px-1.5 text-[13px] tabular-nums text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
        >
          Show {threads.length - SHOWN} more
        </button>
      ) : null}
      {canComment ? (
        <button
          type="button"
          onClick={compose}
          className="easel-hover -mx-1.5 flex h-[30px] w-[calc(100%+12px)] items-center gap-2 rounded-[8px] px-1.5 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
        >
          {/* As wide as the avatars above, so the label lines up with the comment text. */}
          <span className="flex w-[22px] shrink-0 justify-center">
            <MessageSquarePlus size={16} aria-hidden />
          </span>
          Add a comment…
        </button>
      ) : null}
      <div className="mt-3 h-px bg-[var(--border)]" />
    </section>
  );
}
