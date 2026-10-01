"use client";

import { clearOfflineDocs } from "@/editor/collab/offline-store";
import { apiPost } from "@/lib/fetcher";

export function SwitchAccount({ redirectTo }: { redirectTo: string }) {
  return (
    <button
      type="button"
      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      onClick={async () => {
        try {
          await apiPost("/api/auth/logout");
        } catch {
        } finally {
          await clearOfflineDocs().catch(() => {});
          window.location.assign(`/login?redirect=${encodeURIComponent(redirectTo)}`);
        }
      }}
    >
      Switch account
    </button>
  );
}
