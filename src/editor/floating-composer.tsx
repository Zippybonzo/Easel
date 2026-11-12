"use client";

import { apiGet } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Composer, type Member } from "@/ui/comments/composer";
import { useToast } from "@/ui/toast";
import { useBlockNoteEditor } from "@blocknote/react";
import { useEffect, useState } from "react";

type ComposerUser = { id: string; name: string; avatarUrl?: string | null };

// BlockNote's own FloatingComposer is a nested BlockNote editor inside an unthemed shadcn card
// with a "Save" button. This swaps in the same composer the comments panel uses, so an inline
// comment looks and behaves like every other comment: @mentions, Enter to send, Escape to close.
export function createFloatingComposer(user: ComposerUser) {
  return function FloatingComposer() {
    const editor = useBlockNoteEditor();
    const comments = (editor as any).comments;
    const { toast } = useToast();
    const [members, setMembers] = useState<Member[]>([]);

    useEffect(() => {
      apiGet<{ users: Member[] }>("/api/members")
        .then((r) => setMembers(r.users))
        .catch(() => {});
    }, []);

    return (
      <div
        data-inline-composer=""
        onContextMenu={(e) => e.stopPropagation()}
        className="easel-popper flex w-[min(360px,calc(100vw-24px))] items-start gap-2 rounded-[12px] bg-[var(--bg-primary)] p-2"
        style={{ boxShadow: "var(--shadow-popover)" }}
      >
        <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={24} className="mt-1" />
        <Composer
          autoFocus
          members={members}
          submitLabel="Comment"
          className="min-w-0 flex-1"
          onSubmit={async (body) => {
            try {
              await comments.createThread({ initialComment: { body } });
              comments.stopPendingComment();
            } catch (error) {
              toast(
                error instanceof Error && error.message
                  ? error.message
                  : "Couldn’t add the comment. Try again.",
                { tone: "error" },
              );
              throw error;
            }
          }}
        />
      </div>
    );
  };
}
