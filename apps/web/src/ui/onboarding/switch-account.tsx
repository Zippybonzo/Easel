"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { apiPost } from "@/lib/fetcher";
import { clearChatDrafts } from "@/ui/chat/drafts-storage";
import { forgetPushHere } from "@/ui/chat/notifications";
import { clearMailCache } from "@/ui/mail/boot-cache";
import { useState } from "react";

export function SwitchAccount({ redirectTo }: { redirectTo: string }) {
  const [leaving, setLeaving] = useState(false);
  return (
    <button
      type="button"
      disabled={leaving}
      aria-busy={leaving || undefined}
      className="easel-hover rounded-[4px] font-medium text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline disabled:pointer-events-none disabled:opacity-60"
      onClick={async () => {
        setLeaving(true);
        try {
          // This browser stops getting pushes for whoever is signing out.
          await forgetPushHere();
          await apiPost("/api/auth/logout");
        } catch {
        } finally {
          await clearOfflineDocs().catch(() => {});
          clearChatDrafts();
          clearMailCache();
          window.location.assign(`/login?redirect=${encodeURIComponent(redirectTo)}`);
        }
      }}
    >
      {leaving ? "Signing out…" : "Switch account"}
    </button>
  );
}
