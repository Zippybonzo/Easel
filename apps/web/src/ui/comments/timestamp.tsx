"use client";

import { relativeTime } from "@/lib/time";
import { Tooltip } from "../tooltip";

const exact = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A relative time ("5 minutes ago") that gives the exact date and time on hover. */
export function Timestamp({
  iso,
  className,
  side = "top",
}: {
  iso: string;
  className?: string;
  side?: "top" | "bottom" | "left" | "right";
}) {
  return (
    <Tooltip label={exact(iso)} side={side}>
      <time dateTime={iso} className={className} suppressHydrationWarning>
        {relativeTime(iso)}
      </time>
    </Tooltip>
  );
}
