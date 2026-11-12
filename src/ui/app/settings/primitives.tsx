"use client";

import { cn } from "@/lib/cn";
import { Button, iconButtonClass } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Check, Copy, Search, X } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { type ReactNode, useState } from "react";

export function SettingsPage({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="easel-settings-page">
      <header className="easel-settings-page-head">
        <div className="min-w-0 flex-1">
          <h2 className="easel-settings-page-title">{title}</h2>
          {description ? <p className="easel-settings-page-desc">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </header>
      <div className="easel-settings-page-body">{children}</div>
    </div>
  );
}

export function SettingsSection({
  title,
  description,
  actions,
  children,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="easel-settings-section" id={id}>
      <div className="easel-settings-section-head">
        <div className="min-w-0 flex-1">
          <h3 className="easel-settings-section-title">{title}</h3>
          {description ? <p className="easel-settings-section-desc">{description}</p> : null}
        </div>
        {actions ? <div className="easel-settings-section-actions">{actions}</div> : null}
      </div>
      <div className="easel-settings-section-body">{children}</div>
    </section>
  );
}

export function SettingsRow({
  label,
  description,
  control,
  htmlFor,
  stack,
  danger,
}: {
  label: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  htmlFor?: string;
  stack?: boolean;
  danger?: boolean;
}) {
  const Label = htmlFor ? "label" : "div";
  return (
    <div
      className={cn("easel-settings-row", stack && "easel-settings-row-stack")}
      data-settings-row
    >
      <div className="easel-settings-row-text">
        <Label
          {...(htmlFor ? { htmlFor } : {})}
          className="easel-settings-row-label"
          data-danger={danger || undefined}
        >
          {label}
        </Label>
        {description ? <div className="easel-settings-row-desc">{description}</div> : null}
      </div>
      {control ? <div className="easel-settings-row-control">{control}</div> : null}
    </div>
  );
}

/**
 * A list of rows under an optional `data-head` row. Rows are `data-tr`; add `data-compact` for
 * one-line rows, `data-align="start"` to top-align and `group` so trailing actions can use
 * `easel-hover-reveal`.
 */
export function SettingsTable({
  children,
  className,
}: { children: ReactNode; className?: string }) {
  return <div className={cn("easel-settings-table", className)}>{children}</div>;
}

/** The icon button at the end of a table row. It stays out of the way until the row is hovered or focused. */
export const rowActionClass = cn(
  iconButtonClass,
  "easel-hover-reveal data-[state=open]:bg-[var(--bg-hover)]",
);

/** The same button for an action that removes or revokes something. */
export const rowDangerActionClass = cn(rowActionClass, "hover:text-[var(--danger)]");

export function SettingsNote({ children }: { children: ReactNode }) {
  return <p className="easel-settings-note">{children}</p>;
}

export function SettingsEmpty({
  icon,
  children,
  description,
  action,
}: {
  icon?: ReactNode;
  children: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <EmptyState
      compact
      className="py-8"
      icon={icon}
      title={children}
      description={description}
      action={action}
    />
  );
}

const SKELETON_WIDTHS = ["38%", "52%", "30%", "44%"];

/**
 * Stands in for rows that are still loading. Each bar pair sits in a box as tall as the row it
 * replaces (a setting row, or a table row with `table`), so nothing jumps when the data lands.
 */
export function SettingsSkeleton({ rows = 3, table }: { rows?: number; table?: boolean }) {
  return (
    <div className="flex flex-col" aria-hidden>
      {Array.from({ length: rows }, (_, row) => (
        <div
          key={row}
          className={cn(
            "flex items-center gap-6",
            table ? "h-12 border-b border-[var(--border)] last:border-b-0" : "h-[52px]",
          )}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-[12px]" style={{ width: SKELETON_WIDTHS[row % 4] }} />
            <Skeleton
              className="h-[10px]"
              style={{ width: `calc(${SKELETON_WIDTHS[(row + 1) % 4]} * 1.4)` }}
            />
          </div>
          <Skeleton className={cn("h-[18px] shrink-0", table ? "w-[56px]" : "w-[88px]")} />
        </div>
      ))}
    </div>
  );
}

/** The quiet filter field that sits above a table or in a section head. */
export function SettingsSearch({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** Accessible name when it should say more than the placeholder. */
  label?: string;
  className?: string;
}) {
  return (
    <label
      className={cn(
        "flex h-7 w-[200px] items-center gap-1.5 rounded-[8px] bg-[var(--bg-input)] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)] transition-shadow focus-within:shadow-[var(--shadow-focus)]",
        className,
      )}
    >
      <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
      <input
        data-bare
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Escape clears a filter before it is allowed to close the dialog around it.
          if (e.key === "Escape" && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange("");
          }
        }}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--text-tertiary)]"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange("")}
          className="easel-hover -mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        >
          <X size={14} aria-hidden />
        </button>
      ) : null}
    </label>
  );
}

/** Two or three mutually exclusive filters over one list, each with its count. */
export function SettingsTabs<T extends string>({
  label,
  value,
  onChange,
  tabs,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  tabs: readonly { value: T; label: string; count?: number }[];
}) {
  return (
    <div className="flex items-center gap-0.5" role="tablist" aria-label={label}>
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          onClick={() => onChange(tab.value)}
          className={cn(
            "easel-hover flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
            value === tab.value
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
          )}
        >
          {tab.label}
          {tab.count !== undefined ? (
            <span className="text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
              {tab.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/** A short value shown as code: an address, a header, a base URL. */
export function SettingsCode({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <code
      className={cn(
        "max-w-full truncate rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-0.5 font-mono text-[12px] leading-[18px] text-[var(--text-secondary)]",
        className,
      )}
    >
      {children}
    </code>
  );
}

/** A small state label beside a name: Default, Paused. */
export function SettingsTag({
  children,
  tone = "neutral",
}: { children: ReactNode; tone?: "neutral" | "accent" }) {
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center rounded-[4px] px-1.5 text-[11px] font-medium",
        tone === "accent"
          ? "bg-[var(--accent-bg)] text-[var(--accent)]"
          : "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
      )}
    >
      {children}
    </span>
  );
}

/** A secret shown once, right after it is made, with a way to copy it before it is gone. */
export function SettingsSecret({
  title,
  hint,
  value,
  onDone,
}: {
  title: string;
  hint: string;
  value: string;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <div
      role="status"
      className="easel-fade my-2 rounded-[8px] bg-[var(--color-bg-green)] px-3 py-2.5"
    >
      <div className="text-[14px] font-medium">{title}</div>
      <div className="mb-2 text-[12px] text-[var(--text-secondary)]">{hint}</div>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 select-all truncate font-mono text-[12px]">{value}</code>
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
            } catch {
              toast("Could not copy. Select the text and copy it yourself.", { tone: "error" });
            }
          }}
        >
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button size="sm" variant="subtle" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
