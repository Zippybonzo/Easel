"use client";

import { cn } from "@/lib/cn";
import { ChevronRight } from "@/ui/icons";
import Link from "next/link";
import { type ReactNode, useId, useState } from "react";

/**
 * The building blocks every screen of the AI hub is made from, so Chat, Agents, an agent's
 * settings, Skills, Connected tools and Watching read as one place, laid out the way a page in
 * the workspace is: an icon and a big title, quiet view tabs, sections with small labels, rows
 * that highlight under the pointer, gallery cards, and settings as page properties.
 *
 * Nothing here knows about AI. Widths, spacing and motion live here and nowhere else in the
 * hub: a screen picks a width and composes these, it doesn't restyle them.
 */

// ---------------------------------------------------------------------------------------------
// Page

const WIDTHS = {
  /** Reading and writing: chat, a conversation. */
  narrow: "max-w-[720px]",
  /** Lists and settings. */
  default: "max-w-[860px]",
  /** Galleries, an agent's settings beside its test chat. */
  wide: "max-w-[1120px]",
} as const;
export type HubWidth = keyof typeof WIDTHS;

/** The column a hub screen sits in: centred, padded like a page, fading in briefly. */
export function HubPage({
  width = "default",
  className,
  children,
}: {
  width?: HubWidth;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "ai-hub-enter mx-auto flex w-full flex-col px-4 pb-24 sm:px-8 lg:px-12",
        WIDTHS[width],
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * A screen's header, the way a page's is: its icon on a line of its own, the title at page-title
 * size, one line saying what the screen is for, and its main actions at the end of the title.
 */
export function HubHeader({
  icon,
  title,
  description,
  actions,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("pb-6 pt-10 sm:pt-14", className)}>
      {icon ? (
        <div className="mb-3 flex h-12 w-12 items-center justify-center text-[40px] leading-none">
          {icon}
        </div>
      ) : null}
      {/* Actions sit at the end of the title on wide screens, and under the text on a phone,
          where beside it they would squeeze the description into a narrow column. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <div className="min-w-0 flex-1">
          <h1 className="text-[length:var(--title-size)] font-bold leading-[1.2] tracking-[-0.01em] [text-wrap:balance]">
            {title}
          </h1>
          {description ? (
            <p className="mt-2 max-w-[60ch] text-[15px] leading-[1.5] text-[var(--text-secondary)] [text-wrap:pretty]">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2 pb-0.5">{actions}</div> : null}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------------------------
// Sections

/** A labelled stretch of a screen: a small label (and an action) above its content. */
export function HubSection({
  title,
  action,
  description,
  className,
  children,
}: {
  title?: ReactNode;
  action?: ReactNode;
  description?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("mt-8 first:mt-0", className)}>
      {title || action ? (
        <div className="mb-1.5 flex min-h-7 items-center justify-between gap-3 px-2">
          {title ? (
            <h2 className="text-[13px] font-medium text-[var(--text-secondary)]">{title}</h2>
          ) : (
            <span />
          )}
          {action}
        </div>
      ) : null}
      {description ? (
        <p className="-mt-0.5 mb-2 px-2 text-[13px] text-[var(--text-tertiary)] [text-wrap:pretty]">
          {description}
        </p>
      ) : null}
      {children}
    </section>
  );
}

/** A section that folds away, with the toggle triangle pages use. Open state is the reader's. */
export function HubToggle({
  title,
  hint,
  defaultOpen = true,
  trailing,
  children,
}: {
  title: ReactNode;
  /** Shown beside the title while it is folded, so a closed section still says what's in it. */
  hint?: ReactNode;
  defaultOpen?: boolean;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="mt-6 first:mt-0">
      <div className="group flex min-h-9 items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="easel-hover flex min-w-0 flex-1 items-center gap-1 rounded-[4px] py-1 pl-0.5 pr-2 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          <ChevronRight
            size={16}
            data-open={open}
            className="easel-chevron shrink-0 text-[var(--text-tertiary)]"
          />
          <span className="text-[16px] font-semibold">{title}</span>
          {!open && hint ? (
            <span className="ml-2 min-w-0 truncate text-[13px] text-[var(--text-tertiary)]">
              {hint}
            </span>
          ) : null}
        </button>
        {trailing}
      </div>
      <div
        id={id}
        className="grid transition-[grid-template-rows,opacity] duration-[var(--dur-collapse)] ease-[var(--ease-out)]"
        style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }}
        inert={!open}
      >
        <div className="min-h-0 overflow-clip [overflow-clip-margin:4px]">
          <div className="pb-2 pl-6 pt-1">{children}</div>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Rows

/** A list of rows. Rows sit flush with no dividers, as lists in a page do. */
export function HubList({ className, children }: { className?: string; children: ReactNode }) {
  return <ul className={cn("flex flex-col", className)}>{children}</ul>;
}

const rowClass =
  "group easel-hover flex w-full min-w-0 items-center gap-3 rounded-[6px] px-2 py-2 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]";

/**
 * One row: an icon, a title with an optional line under it, quiet meta at the end (a time, a
 * count) and anything trailing (a menu, a switch) that shows on hover. A row with `href` is a
 * link, with `onClick` a button, with neither plain.
 */
export function HubRow({
  icon,
  title,
  description,
  meta,
  trailing,
  href,
  onClick,
  active,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  /** Revealed on hover and focus (always on touch screens). */
  trailing?: ReactNode;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  className?: string;
}) {
  const body = (
    <>
      {icon ? (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center text-[18px] leading-none text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[14px] font-medium leading-[1.4] text-[var(--text-primary)]">
          {title}
        </span>
        {description ? (
          <span className="truncate text-[13px] leading-[1.4] text-[var(--text-secondary)]">
            {description}
          </span>
        ) : null}
      </span>
      {meta ? (
        <span
          className={cn(
            "flex shrink-0 items-center gap-2 text-[12px] tabular-nums text-[var(--text-tertiary)]",
            // The row's actions appear where its meta is: the meta steps aside for them rather
            // than being printed over, and on touch screens, where actions always show, it waits.
            trailing &&
              "transition-opacity duration-[var(--dur-hover)] [li:focus-within_&]:opacity-0 [li:hover_&]:opacity-0 [@media(pointer:coarse)]:hidden",
          )}
        >
          {meta}
        </span>
      ) : null}
    </>
  );
  const cls = cn(rowClass, active && "bg-[var(--bg-hover)]", className);
  // A row that does something darkens while pressed, as the sidebar's rows do.
  const pressable = cn(cls, "active:bg-[var(--bg-active)]");
  return (
    <li className="relative flex items-center">
      {href ? (
        <Link href={href} className={pressable}>
          {body}
        </Link>
      ) : onClick ? (
        <button type="button" onClick={onClick} className={pressable}>
          {body}
        </button>
      ) : (
        <div className={cn(cls, "hover:bg-transparent")}>{body}</div>
      )}
      {trailing ? (
        <span className="absolute right-2 flex items-center gap-1 opacity-0 transition-opacity duration-[var(--dur-hover)] group-hover:opacity-100 has-[:focus-visible]:opacity-100 [li:hover>&]:opacity-100 [@media(pointer:coarse)]:opacity-100">
          {trailing}
        </span>
      ) : null}
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Gallery

/** Cards in a grid: one column on a phone, two on a tablet, three when there is room. */
export function HubGallery({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {children}
    </div>
  );
}

/**
 * A gallery card: an icon, a title, two lines of description and an optional footer (a status,
 * a "Use" label). The whole card is the target; it lifts a little under the pointer.
 */
export function HubCard({
  icon,
  title,
  description,
  badge,
  footer,
  href,
  onClick,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Top-right: a status such as “Paused”. */
  badge?: ReactNode;
  footer?: ReactNode;
  href?: string;
  onClick?: () => void;
  className?: string;
}) {
  const cls = cn(
    "group relative flex min-h-[132px] flex-col gap-2 rounded-[8px] bg-[var(--bg-primary)] p-3.5 text-left outline-none",
    "shadow-[inset_0_0_0_1px_var(--border)] transition-[box-shadow,translate,background-color] duration-[var(--dur-fade)] ease-[var(--ease-out)] active:duration-[var(--dur-press)]",
    "hover:-translate-y-px hover:bg-[var(--bg-secondary)] hover:shadow-[inset_0_0_0_1px_var(--border-strong),var(--shadow-card)] focus-visible:shadow-[var(--shadow-focus)] active:translate-y-0",
    "motion-reduce:transition-none motion-reduce:hover:translate-y-0",
    className,
  );
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        {icon ? (
          <span className="flex h-8 w-8 items-center justify-center text-[24px] leading-none">
            {icon}
          </span>
        ) : (
          <span />
        )}
        {badge}
      </div>
      <div className="min-w-0">
        <div className="truncate text-[14px] font-semibold text-[var(--text-primary)]">{title}</div>
        {description ? (
          <p className="mt-0.5 line-clamp-2 text-[13px] leading-[1.45] text-[var(--text-secondary)]">
            {description}
          </p>
        ) : null}
      </div>
      {footer ? (
        <div className="mt-auto flex items-center gap-2 pt-1 text-[12px] text-[var(--text-tertiary)]">
          {footer}
        </div>
      ) : null}
    </>
  );
  if (href)
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={cls}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

/** A small status chip for a card or row: neutral, working, attention, off. */
export function HubBadge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "working" | "attention" | "off";
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[12px] font-medium leading-none",
        tone === "neutral" && "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
        tone === "working" && "bg-[var(--ai-bg)] text-[var(--ai-text)]",
        tone === "attention" && "bg-[var(--color-bg-orange)] text-[var(--color-text-orange)]",
        tone === "off" && "bg-[var(--bg-hover)] text-[var(--text-tertiary)]",
      )}
    >
      {tone === "working" ? (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current motion-reduce:animate-none" />
      ) : null}
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Empty

/** Nothing here yet: one quiet line of what will appear, and how to start. Left-aligned. */
export function HubEmpty({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-[8px] border border-dashed border-[var(--border-strong)] px-3 py-3",
        className,
      )}
    >
      {icon ? (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center text-[18px] text-[var(--text-tertiary)]">
          {icon}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium text-[var(--text-secondary)]">{title}</div>
        {description ? (
          <p className="mt-0.5 text-[13px] leading-[1.45] text-[var(--text-tertiary)] [text-wrap:pretty]">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="shrink-0 self-center">{action}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Properties

/** Settings laid out as a page's properties: a column of labels and a column of values. */
export function PropertyList({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("flex flex-col", className)}>{children}</div>;
}

/**
 * One property: an icon and a label on the left (a fixed column, as page properties have), the
 * control on the right, and a hint that opens under it on hover or focus. On a phone the label
 * sits above and the hint always shows.
 */
export function PropertyRow({
  icon,
  label,
  hint,
  children,
  className,
}: {
  icon?: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "group/property flex flex-col gap-1 py-1 sm:flex-row sm:items-start sm:gap-2 [&+&]:mt-0.5",
        className,
      )}
    >
      <div className="flex h-8 w-full shrink-0 items-center gap-1.5 px-1.5 text-[14px] text-[var(--text-secondary)] sm:w-[180px]">
        {icon ? (
          <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
            {icon}
          </span>
        ) : null}
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-h-8 items-center">{children}</div>
        {hint ? (
          // Page properties stay calm: a hint opens under its property while the pointer or
          // focus is on it, and is always there on touch screens, which have no hover.
          <div className="grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity] duration-[var(--dur-collapse)] ease-[var(--ease-out)] group-hover/property:grid-rows-[1fr] group-hover/property:opacity-100 group-focus-within/property:grid-rows-[1fr] group-focus-within/property:opacity-100 motion-reduce:transition-none [@media(pointer:coarse)]:grid-rows-[1fr] [@media(pointer:coarse)]:opacity-100">
            <p className="min-h-0 overflow-hidden px-1.5 text-[12px] leading-[1.45] text-[var(--text-tertiary)] [text-wrap:pretty]">
              <span className="block pt-0.5">{hint}</span>
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
