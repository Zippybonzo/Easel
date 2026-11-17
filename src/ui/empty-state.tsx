import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  compact,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        // Fades in, so an empty list that replaces a skeleton doesn't pop.
        "easel-fade flex flex-col items-center justify-center gap-2 text-center",
        compact ? "px-4 py-10" : "px-6 py-20",
        className,
      )}
    >
      {icon ? (
        <span className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-tertiary)]">
          {icon}
        </span>
      ) : null}
      <div className="text-[14px] font-medium leading-5 text-[var(--text-secondary)] [text-wrap:balance]">
        {title}
      </div>
      {description ? (
        <div className="-mt-1 max-w-[320px] text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
          {description}
        </div>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
