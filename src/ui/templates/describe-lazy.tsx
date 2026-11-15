"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import dynamic from "next/dynamic";
import { AiMark } from "../ai/mark";
import { Skeleton } from "../skeleton";

export const DescribeDatabase = dynamic(() => import("./describe-database"), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-6 md:flex-row">
      <Skeleton className="h-40 w-full md:h-full md:w-[300px]" />
      <Skeleton className="min-h-[200px] flex-1" radius={12} />
    </div>
  ),
});

/** True when the person can use this: AI on and the autofill feature granted to them. */
export const useCanDescribe = () => useAi().can("autofill");

/** The way in, shown above the template cards. Renders nothing when AI or autofill is off. */
export function DescribeBanner({ onPick, className }: { onPick: () => void; className?: string }) {
  if (!useCanDescribe()) return null;
  return (
    <button
      type="button"
      onClick={onPick}
      className={cn(
        "easel-hover group flex w-full items-center gap-3 rounded-[12px] px-4 py-3 text-left outline-none",
        "shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]",
        className,
      )}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-secondary)]">
        <AiMark size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold leading-[20px]">
          Describe your database
        </span>
        <span className="block truncate text-[13px] leading-[18px] text-[var(--text-secondary)]">
          Say what you want to track and see a draft before anything is created.
        </span>
      </span>
    </button>
  );
}
