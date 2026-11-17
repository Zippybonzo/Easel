"use client";

import { cn } from "@/lib/cn";
import Link from "next/link";
import { Tooltip } from "../tooltip";
import { useIntentPrefetch } from "./page-link";

export function headerButtonClass({
  active,
  size = "default",
}: {
  active?: boolean;
  size?: "default" | "touch";
}) {
  // easel-press: the same hover ease as the other icon buttons, plus their dip while pressed.
  return cn(
    "easel-press relative flex shrink-0 items-center justify-center rounded-[6px] disabled:pointer-events-none disabled:opacity-40",
    size === "touch" ? "easel-tap-target h-9 w-9" : "h-7 w-7",
    active
      ? "bg-[var(--sidebar-active)] text-[var(--text-primary)]"
      : "text-[var(--text-tertiary)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--sidebar-active)]",
  );
}

export function HeaderButton({
  label,
  shortcut,
  onClick,
  href,
  active,
  badge,
  disabled,
  expanded,
  controls,
  buttonRef,
  onIntent,
  size = "default",
  tooltipSide = "bottom",
  children,
}: {
  label: string;
  shortcut?: string;
  onClick?: () => void;
  href?: string;
  active?: boolean;
  badge?: number;
  disabled?: boolean;
  expanded?: boolean;
  controls?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onIntent?: () => void;
  size?: "default" | "touch";
  tooltipSide?: "top" | "bottom";
  children: React.ReactNode;
}) {
  const className = headerButtonClass({ active, size });
  const prefetch = useIntentPrefetch(href);
  const ariaLabel = badge ? `${label} (${badge} unread)` : label;
  const content = (
    <>
      {children}
      {badge ? (
        <span className="absolute -right-0.5 -top-0.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-[var(--danger-fill)] px-1 text-[10px] font-semibold leading-none tabular-nums text-white ring-2 ring-[var(--bg-sidebar)]">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </>
  );
  return (
    <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>
      {href ? (
        <Link
          href={href}
          prefetch={false}
          {...prefetch}
          className={className}
          aria-label={ariaLabel}
          aria-current={active ? "page" : undefined}
        >
          {content}
        </Link>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          className={className}
          onClick={onClick}
          onPointerEnter={onIntent}
          onFocus={onIntent}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup={expanded === undefined ? undefined : "dialog"}
          aria-expanded={expanded}
          aria-controls={expanded ? controls : undefined}
        >
          {content}
        </button>
      )}
    </Tooltip>
  );
}
