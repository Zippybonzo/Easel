"use client";

import { apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Eye } from "@/ui/icons";
import { useEffect, useState } from "react";

export const INSPECT_BANNER_HEIGHT = 32;

const TOKENS = `
.easel-inspect-banner {
  --inspect-bg: #fbecc0;
  --inspect-text: #5b3f00;
  --inspect-border: #e8cf85;
  --inspect-hover: rgba(91, 63, 0, 0.12);
}
:is(:root[data-theme="dark"], :root[data-theme="amoled"]) .easel-inspect-banner {
  --inspect-bg: #4a3a12;
  --inspect-text: #f6e2a6;
  --inspect-border: #6b5520;
  --inspect-hover: rgba(246, 226, 166, 0.14);
}
`;

export function InspectBanner({
  subjectName,
  workspaceName,
  expiresAt,
}: {
  subjectName: string;
  workspaceName: string;
  expiresAt: string;
}) {
  const [, tick] = useState(0);
  const [ending, setEnding] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const end = async () => {
    setEnding(true);
    setFailed(false);
    try {
      await apiPost("/api/admin/inspect/end");
      window.location.assign("/admin");
    } catch {
      setFailed(true);
      setEnding(false);
    }
  };

  return (
    <div
      role="status"
      className="easel-inspect-banner relative z-40 flex shrink-0 items-center gap-2 border-b px-3 text-[13px]"
      style={{
        height: INSPECT_BANNER_HEIGHT,
        background: "var(--inspect-bg, #fbecc0)",
        color: "var(--inspect-text, #5b3f00)",
        borderColor: "var(--inspect-border, #e8cf85)",
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: TOKENS }} />
      <Eye size={14} className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        Viewing as <span className="font-semibold">{subjectName}</span> in{" "}
        <span className="font-semibold">{workspaceName}</span>
        <span className="px-1.5 opacity-60">·</span>Read-only
        <span className="px-1.5 opacity-60">·</span>
        <span suppressHydrationWarning>Ends {relativeTime(expiresAt)}</span>
      </span>
      {failed ? <span className="shrink-0 text-[12px]">Could not end. Try again.</span> : null}
      <button
        type="button"
        onClick={end}
        disabled={ending}
        className="easel-hover h-6 shrink-0 rounded-[4px] px-2 text-[12px] font-medium hover:bg-[var(--inspect-hover,rgba(91,63,0,0.12))] disabled:opacity-50"
        style={{ border: "1px solid var(--inspect-border, #e8cf85)" }}
      >
        {ending ? "Ending…" : "End"}
      </button>
    </div>
  );
}
