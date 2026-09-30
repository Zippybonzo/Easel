"use client";

import { cn } from "@/lib/cn";
import { Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";

export function LoadMore({
  onLoad,
  loading,
  className,
  label = "Load more",
}: {
  onLoad: () => void;
  loading: boolean;
  className?: string;
  label?: string;
}) {
  const sentinel = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ onLoad, loading });
  latest.current = { onLoad, loading };

  useEffect(() => {
    const node = sentinel.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !latest.current.loading)
          latest.current.onLoad();
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={sentinel} className={cn("flex min-h-[32px] items-center", className)}>
      <button
        type="button"
        disabled={loading}
        onClick={onLoad}
        className="easel-hover flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
      >
        {loading ? <Loader2 size={13} className="animate-spin" /> : null}
        {label}
      </button>
    </div>
  );
}
