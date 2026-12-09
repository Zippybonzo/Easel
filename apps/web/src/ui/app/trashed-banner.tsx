"use client";

import { apiDelete, apiPost } from "@/lib/fetcher";
import { RotateCcw, Trash2 } from "@/ui/icons";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../button";
import { useConfirm } from "../confirm";
import { useToast } from "../toast";
import { markLanded } from "./landed";

/** Shown above a page that is in Trash: it opens read-only, with a way out. */
export function TrashedBanner({ pageId, canManage }: { pageId: string; canManage: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);

  const restore = async () => {
    setBusy(true);
    try {
      await apiPost(`/api/pages/${pageId}/restore`);
    } catch {
      toast("Couldn’t restore the page", { tone: "error" });
      setBusy(false);
      return;
    }
    markLanded(pageId, "restored");
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
    toast("Page restored");
    router.refresh();
    // The banner goes when the refresh lands; until then the buttons work again.
    setBusy(false);
  };

  const purge = async () => {
    const ok = await confirm({
      title: "Delete this page permanently?",
      description: "This cannot be undone.",
      confirmLabel: "Delete permanently",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await apiDelete(`/api/trash/${pageId}`);
    } catch {
      toast("Couldn’t delete the page", { tone: "error" });
      setBusy(false);
      return;
    }
    toast("Page deleted permanently");
    router.push("/");
  };

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-center gap-3 border-b border-[var(--border)] bg-[var(--bg-hover)] px-4 py-2 text-[13px] text-[var(--text-secondary)]"
    >
      <span>This page is in Trash.</span>
      {canManage ? (
        <span className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void restore()}>
            <RotateCcw size={13} /> Restore
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="text-[var(--danger-text)]"
            disabled={busy}
            onClick={() => void purge()}
          >
            <Trash2 size={13} /> Delete permanently
          </Button>
        </span>
      ) : null}
    </div>
  );
}
