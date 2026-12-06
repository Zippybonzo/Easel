import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

const WIDTHS = {
  /** Lists you read down: Inbox, Updates, Trash, Search. */
  narrow: "max-w-[760px]",
  /** Grids and dashboards: Home, Bases, Templates, a teamspace's home. */
  wide: "max-w-[960px]",
} as const;

/**
 * The column every workspace screen that is not a page sits in (Home, Inbox, Updates, Trash,
 * Bases, Templates, Search), so they all start at the same height, share two widths and keep
 * the same gutters as the editor on a phone.
 */
export function Screen({
  width = "narrow",
  className,
  children,
}: {
  width?: keyof typeof WIDTHS;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn("mx-auto w-full px-4 pb-16 pt-8 sm:px-12 sm:pt-12", WIDTHS[width], className)}
    >
      {children}
    </div>
  );
}

/** A screen's title, an optional line under it, and its actions on the title's baseline. */
export function ScreenHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn("mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3", className)}
    >
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold leading-[1.2] tracking-[-0.01em] [text-wrap:balance]">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-[60ch] text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** A small heading over a group of rows or cards on a screen. */
export function ScreenSection({
  title,
  icon,
  action,
  className,
  children,
}: {
  title: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("mb-10", className)}>
      <div className="mb-2 flex h-6 items-center gap-1.5 px-0.5">
        {icon ? (
          <span
            aria-hidden
            className="flex h-4 w-4 items-center justify-center text-[var(--text-tertiary)]"
          >
            {icon}
          </span>
        ) : null}
        <h2 className="text-[12px] font-medium text-[var(--text-secondary)]">{title}</h2>
        {action ? <div className="ml-auto">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
