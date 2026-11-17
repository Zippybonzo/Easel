"use client";

import { cn } from "@/lib/cn";
import { Check, ChevronDown, ChevronLeft, ChevronRight, X } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import type { ReactNode } from "react";

// Rows sit flush in a clipping panel, so the focus ring is inset, as on sidebar rows.
export const rowClass =
  "easel-hover flex h-[30px] w-full min-w-0 items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:outline-offset-[-2px] disabled:pointer-events-none disabled:opacity-40";

export function PanelHeader({
  title,
  onBack,
  onClose,
}: {
  title: ReactNode;
  onBack?: () => void;
  onClose?: () => void;
}) {
  return (
    <div className="flex h-[38px] shrink-0 items-center gap-1 px-1.5">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="easel-hover easel-press flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)]"
        >
          <ChevronLeft size={16} />
        </button>
      ) : null}
      <span className="min-w-0 flex-1 truncate px-1 text-[14px] font-semibold">{title}</span>
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="easel-hover easel-press mr-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
        >
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-[26px] items-center px-2 pt-1 text-[12px] font-medium text-[var(--text-secondary)]">
      {children}
    </div>
  );
}

export function Divider() {
  return <div className="mx-1 my-1 h-px bg-[var(--border)]" />;
}

export function SettingRow({
  icon,
  label,
  value,
  onClick,
  chevron = true,
  destructive,
  disabled,
  trailing,
  selected,
  panel,
}: {
  icon?: ReactNode;
  label: ReactNode;
  value?: ReactNode;
  onClick?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  trailing?: ReactNode;
  /** One choice of several: announced as pressed, and drawn with the trailing check. */
  selected?: boolean;
  /** The sub-panel this row opens, so focus can come back to it. */
  panel?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected === undefined ? undefined : selected}
      data-panel={panel}
      className={cn(rowClass, destructive && "text-[var(--danger-text)]")}
    >
      {icon ? (
        <span
          className={cn(
            "flex w-4 shrink-0 items-center justify-center",
            destructive ? "text-[var(--danger-text)]" : "text-[var(--text-secondary)]",
          )}
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {value !== undefined && value !== null ? (
        <span className="max-w-[45%] shrink-0 truncate text-[13px] text-[var(--text-secondary)]">
          {value}
        </span>
      ) : null}
      {trailing}
      {chevron && onClick ? (
        <ChevronRight size={14} className="shrink-0 text-[var(--text-tertiary)]" />
      ) : null}
    </button>
  );
}

export function ToggleRow({
  icon,
  label,
  checked,
  onChange,
  disabled,
}: {
  icon?: ReactNode;
  label: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  // A label, so the whole row toggles the switch and the switch is named by the row's text.
  return (
    <label className={cn(rowClass, "cursor-pointer", disabled && "pointer-events-none opacity-40")}>
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </label>
  );
}

export function ChoiceRow<T extends string>({
  icon,
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  icon?: ReactNode;
  label: ReactNode;
  value: T | null | undefined;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (next: T) => void;
  disabled?: boolean;
}) {
  const current = options.find((o) => o.value === value);
  return (
    <Menu modal={false}>
      <MenuTrigger asChild disabled={disabled}>
        <button type="button" className={cn(rowClass, "data-[state=open]:bg-[var(--bg-hover)]")}>
          {icon ? (
            <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
              {icon}
            </span>
          ) : null}
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className="flex max-w-[50%] shrink-0 items-center gap-0.5 text-[13px] text-[var(--text-secondary)]">
            <span className="truncate">{current?.label ?? "None"}</span>
            <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          </span>
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="min-w-[170px]">
        {options.map((o) => (
          <MenuItem key={o.value} icon={o.icon} onSelect={() => onChange(o.value)}>
            <span className="flex items-center justify-between gap-3">
              <span className="truncate">{o.label}</span>
              {o.value === value ? (
                <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
              ) : null}
            </span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
