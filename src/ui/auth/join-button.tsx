"use client";

import { ApiError, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { AUTH_SUBMIT_CLASS } from "./fields";

const FAILURES: Record<string, string> = {
  workspace_full: "This workspace has no free member seats. Ask an admin to make room.",
  membership_inactive: "Your access to this workspace was paused or removed. Ask an admin.",
  used: "This invite link has been used up. Ask for a new one.",
  expired: "This invite link has expired. Ask for a new one.",
  revoked: "This invite link was turned off. Ask for a new one.",
};

export function JoinButton({ token, workspaceName }: { token: string; workspaceName: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        disabled={busy}
        className={`${AUTH_SUBMIT_CLASS} flex items-center justify-center gap-2 disabled:opacity-70`}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const res = await apiPost<{ ok: true; slug: string }>(`/api/join/${token}`);
            window.location.assign(workspacePath(res.slug));
          } catch (e) {
            const reason = e instanceof ApiError ? (e.details as any)?.reason : null;
            setError(
              (reason && FAILURES[reason]) ||
                (e instanceof ApiError ? e.message : "Could not join. Try again."),
            );
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 size={16} className="animate-spin" /> : null}
        Join {workspaceName}
      </button>
      {error ? <p className="text-[13px] text-[var(--color-text-red)]">{error}</p> : null}
    </div>
  );
}
