"use client";

import { apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import {
  type LeaveDetail as Detail,
  canRejoinAsBefore,
  leaveDescription,
} from "@/lib/teamspace-leave";
import { useCallback } from "react";
import { useConfirm } from "../confirm";
import { useToast } from "../toast";
import { offerUndo } from "../undo";
import { useWorkspace } from "./providers";

/**
 * Leaving a teamspace, the same way everywhere (sidebar, Browse, its settings). When the person
 * could come straight back as they were, it happens at once with Undo; otherwise it asks first,
 * and says what coming back would take. Resolves true when they left.
 */
export function useLeaveTeamspace() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const { user } = useWorkspace();
  return useCallback(
    async (
      ts: { id: string; name: string },
      after?: () => void | Promise<void>,
    ): Promise<boolean> => {
      const detail = await apiGet<Detail>(`/api/teamspaces/${ts.id}`).catch(() => null);
      const undoable = canRejoinAsBefore(detail);
      if (
        !undoable &&
        !(await confirm({
          title: `Leave “${ts.name}”?`,
          description: leaveDescription(detail),
          confirmLabel: "Leave teamspace",
        }))
      )
        return false;
      try {
        await apiDelete(`/api/teamspaces/${ts.id}/members/${user.id}`);
      } catch (e) {
        toast((e as Error).message || "Couldn’t leave the teamspace", { tone: "error" });
        return false;
      }
      if (undoable)
        offerUndo(toast, {
          done: `You left ${ts.name}`,
          undo: async () => {
            const res = await apiPost<{ status: string }>(`/api/teamspaces/${ts.id}/join`);
            if (res.status !== "joined" && res.status !== "member")
              throw new Error(`Couldn’t rejoin ${ts.name}`);
          },
          afterUndo: () => {
            window.dispatchEvent(new Event("easel:sidebar-refresh"));
            return after?.();
          },
        });
      else toast(`You left ${ts.name}`);
      await after?.();
      return true;
    },
    [confirm, toast, user.id],
  );
}
