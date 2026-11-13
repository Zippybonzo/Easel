"use client";

import { apiDelete, apiPut } from "@/lib/fetcher";
import { useCallback } from "react";
import { useToast } from "../toast";

/** "Kit", "Kit and Nova", "Kit, Nova and 2 more". */
export function namesList(names: string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** What to say when people @-mentioned in a comment can't open the page. */
export function cantOpenNote(names: string[]): string | null {
  if (!names.length) return null;
  return `${namesList(names)} can't open this page, so they weren't notified`;
}

export type PostedComment = { cantOpen?: string[]; canShare?: boolean } | null | undefined;

/**
 * After a comment is posted: if someone it mentions can't open the page, say so, and let
 * whoever can share the page give them "Can comment" from the toast (with Undo).
 */
export function useMentionAccessNote(
  pageId: string,
  members: readonly { id: string; name: string }[],
) {
  const { toast } = useToast();
  return useCallback(
    (posted: PostedComment) => {
      const ids = posted?.cantOpen ?? [];
      const names = ids.map((id) => members.find((m) => m.id === id)?.name ?? "Someone");
      const note = cantOpenNote(names);
      if (!note) return;
      if (!posted?.canShare) {
        toast(note);
        return;
      }
      const who = namesList(names);
      const unshare = () =>
        void Promise.all(
          ids.map((id) =>
            apiDelete(`/api/pages/${pageId}/shares?subjectType=user&subjectId=${id}`),
          ),
        ).catch(() => toast(`Couldn't take the page back from ${who}`, { tone: "error" }));
      const share = async () => {
        try {
          for (const id of ids)
            await apiPut(`/api/pages/${pageId}/shares`, {
              subjectType: "user",
              subjectId: id,
              role: "comment",
            });
          toast(`${who} can comment now`, { action: { label: "Undo", onClick: unshare } });
        } catch (e) {
          toast((e as Error).message || "Couldn't share the page", { tone: "error" });
        }
      };
      toast(note, { action: { label: "Share", onClick: () => void share() } });
    },
    [pageId, members, toast],
  );
}
