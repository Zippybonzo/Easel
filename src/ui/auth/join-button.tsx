"use client";

import { ApiError, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { Loader2 } from "@/ui/icons";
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
        aria-busy={busy || undefined}
        className={AUTH_SUBMIT_CLASS}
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
                (e instanceof ApiError ? e.message : "Couldn’t join the workspace. Try again."),
            );
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 size={16} className="easel-spin shrink-0" aria-hidden /> : null}
        <span className="min-w-0 truncate">Join {workspaceName}</span>
      </button>
      {/* The message eases open instead of nudging the button. */}
      <div
        className={`grid transition-[grid-template-rows] duration-[var(--dur-collapse)] ease-[var(--ease-out)] ${
          error ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
        }`}
      >
        <div className="overflow-hidden">
          <p
            role="alert"
            className="text-[13px] leading-[18px] text-[var(--danger-text)] [text-wrap:pretty]"
          >
            {error}
          </p>
        </div>
      </div>
    </div>
  );
}
