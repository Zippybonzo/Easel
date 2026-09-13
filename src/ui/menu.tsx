"use client";

import { cn } from "@/lib/cn";
import { formatCombo } from "@/lib/keyboard";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;
export const MenuSub = DropdownMenu.Sub;
export const MenuPortal = DropdownMenu.Portal;

export const menuContentClass =
  "z-50 min-w-[180px] max-h-[70vh] overflow-y-auto easel-scroll rounded-[6px] bg-[var(--bg-primary)] p-2 text-[14px] easel-pop origin-[var(--radix-dropdown-menu-content-transform-origin)]";

export function MenuContent({
  children,
  className,
  align = "start",
  sideOffset = 4,
  ...props
}: DropdownMenu.DropdownMenuContentProps) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(menuContentClass, className)}
        style={{ boxShadow: "var(--shadow-popover)" }}
        {...props}
      >
        {children}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
}

export function MenuItem({
  children,
  icon,
  shortcut,
  destructive,
  className,
  ...props
}: DropdownMenu.DropdownMenuItemProps & {
  icon?: ReactNode;
  shortcut?: string;
  destructive?: boolean;
}) {
  return (
    <DropdownMenu.Item
      className={cn(
        "flex h-7 cursor-pointer select-none items-center gap-2 rounded-[4px] px-2 outline-none data-[highlighted]:bg-[var(--bg-hover)] data-[disabled]:opacity-40 data-[disabled]:pointer-events-none",
        destructive ? "text-[var(--danger)]" : "text-[var(--text-primary)]",
        className,
      )}
      {...props}
    >
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="flex-1 truncate">{children}</span>
      {shortcut ? (
        <span className="ml-3 shrink-0 text-[12px] text-[var(--text-tertiary)]">
          {formatCombo(shortcut)}
        </span>
      ) : null}
    </DropdownMenu.Item>
  );
}

export function MenuCheckboxItem({
  children,
  checked,
  onCheckedChange,
  icon,
}: {
  children: ReactNode;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  icon?: ReactNode;
}) {
  return (
    <DropdownMenu.CheckboxItem
      checked={checked}
      onCheckedChange={onCheckedChange}
      onSelect={(e) => e.preventDefault()}
      className="flex h-7 cursor-pointer select-none items-center gap-2 rounded-[4px] px-2 outline-none data-[highlighted]:bg-[var(--bg-hover)]"
    >
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="flex-1 truncate">{children}</span>
      <DropdownMenu.ItemIndicator>
        <Check size={14} className="text-[var(--text-secondary)]" />
      </DropdownMenu.ItemIndicator>
    </DropdownMenu.CheckboxItem>
  );
}

export function MenuRadioGroup({
  value,
  onValueChange,
  children,
}: {
  value: string;
  onValueChange: (v: string) => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.RadioGroup value={value} onValueChange={onValueChange}>
      {children}
    </DropdownMenu.RadioGroup>
  );
}

export function MenuRadioItem({ value, children }: { value: string; children: ReactNode }) {
  return (
    <DropdownMenu.RadioItem
      value={value}
      className="flex h-7 cursor-pointer select-none items-center gap-2 rounded-[4px] px-2 outline-none data-[highlighted]:bg-[var(--bg-hover)]"
    >
      <span className="flex-1 truncate">{children}</span>
      <DropdownMenu.ItemIndicator>
        <Check size={14} className="text-[var(--text-secondary)]" />
      </DropdownMenu.ItemIndicator>
    </DropdownMenu.RadioItem>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu.Label className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
      {children}
    </DropdownMenu.Label>
  );
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="my-1.5 -mx-2 h-px bg-[var(--border)]" />;
}

export function MenuSubTrigger({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <DropdownMenu.SubTrigger className="flex h-7 cursor-pointer select-none items-center gap-2 rounded-[4px] px-2 outline-none data-[highlighted]:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]">
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="flex-1 truncate">{children}</span>
      <ChevronRight size={14} className="text-[var(--text-tertiary)]" />
    </DropdownMenu.SubTrigger>
  );
}

export function MenuSubContent({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.SubContent
        sideOffset={4}
        className={menuContentClass}
        style={{ boxShadow: "var(--shadow-popover)" }}
      >
        {children}
      </DropdownMenu.SubContent>
    </DropdownMenu.Portal>
  );
}
