"use client";

import { cn } from "@/lib/cn";
import { useEffect, useState } from "react";

/**
 * The day typed text resolves to, shown under a date field as it changes and announced once
 * typing pauses, so a screen reader hears "Friday, 20 November" and not every step on the way.
 */
export function DayHint({ hint, className }: { hint: string; className?: string }) {
  const [announced, setAnnounced] = useState("");
  useEffect(() => {
    if (!hint) {
      setAnnounced("");
      return;
    }
    const timer = setTimeout(() => setAnnounced(hint), 600);
    return () => clearTimeout(timer);
  }, [hint]);
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "block px-0.5 text-[12px] leading-4 text-[var(--text-secondary)]",
          hint && "mt-1",
          className,
        )}
      >
        {hint}
      </span>
      <span aria-live="polite" className="sr-only">
        {announced}
      </span>
    </>
  );
}
