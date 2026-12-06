"use client";

import { cn } from "@/lib/cn";
import { type ReactNode, useEffect } from "react";

const KEY = "easel-arrived";
/** --dur-arrive plus five --arrive-step delays, with a little slack. */
const SETTLE_MS = 900;

const arrivedList = (): string[] =>
  (document.documentElement.dataset.arrived ?? "").split(" ").filter(Boolean);

/**
 * Stages its children in with `.easel-arrive` the first time a screen is seen in this tab,
 * and appears in place every time after. The root layout's pre-paint script restores the list
 * from sessionStorage, so a reload doesn't replay it either. The `[data-arrived~=…]` rule in
 * globals.css does the skipping; this only records the visit once the entrance has finished.
 */
export function ArriveOnce({
  id,
  className,
  children,
}: {
  id: string;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (arrivedList().includes(id)) return;
    const timer = setTimeout(() => {
      const next = [...arrivedList(), id].join(" ");
      document.documentElement.dataset.arrived = next;
      try {
        sessionStorage.setItem(KEY, next);
      } catch {}
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [id]);

  return (
    <div data-arrive={id} className={cn("easel-arrive", className)}>
      {children}
    </div>
  );
}
