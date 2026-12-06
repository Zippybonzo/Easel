"use client";

import { cn } from "@/lib/cn";
import { Loader2 } from "@/ui/icons";
import { useCallback, useEffect, useRef, useState } from "react";

export function LoadMore({
  onLoad,
  loading,
  failed,
  className,
  label = "Load more",
}: {
  onLoad: () => unknown;
  loading: boolean;
  failed?: boolean;
  className?: string;
  label?: string;
}) {
  const sentinel = useRef<HTMLDivElement | null>(null);
  const [errored, setErrored] = useState(false);
  const blocked = failed ?? errored;
  const latest = useRef({ onLoad, loading, blocked });
  latest.current = { onLoad, loading, blocked };

  const run = useCallback(() => {
    const outcome = latest.current.onLoad();
    if (outcome instanceof Promise)
      outcome.then(
        (ok) => setErrored(ok === false),
        () => setErrored(true),
      );
  }, []);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((e) => e.isIntersecting) &&
          !latest.current.loading &&
          !latest.current.blocked
        )
          run();
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [run]);

  return (
    <div ref={sentinel} className={cn("flex min-h-[32px] items-center", className)}>
      {blocked ? (
        <span className="flex h-7 items-center gap-1 px-2 text-[13px] text-[var(--text-secondary)]">
          Could not load more ·
          <button
            type="button"
            disabled={loading}
            onClick={run}
            className="easel-hover flex h-6 items-center gap-1 rounded-[6px] px-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:pointer-events-none disabled:opacity-60"
          >
            {loading ? <Loader2 size={14} className="easel-spin" /> : null}
            Retry
          </button>
        </span>
      ) : (
        <button
          type="button"
          disabled={loading}
          onClick={run}
          className="easel-hover flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none"
        >
          {loading ? <Loader2 size={14} className="easel-spin" /> : null}
          {label}
        </button>
      )}
    </div>
  );
}
