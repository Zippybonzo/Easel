"use client";

import { apiPost } from "@/lib/fetcher";

export function SwitchAccount({ redirectTo }: { redirectTo: string }) {
  return (
    <button
      type="button"
      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      onClick={async () => {
        try {
          await apiPost("/api/auth/logout");
        } finally {
          window.location.assign(`/login?redirect=${encodeURIComponent(redirectTo)}`);
        }
      }}
    >
      Switch account
    </button>
  );
}
