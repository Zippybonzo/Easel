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
  "easel-popper easel-scroll z-50 flex min-w-[180px] max-w-[calc(100vw-24px)] flex-col overflow-y-auto overflow-x-hidden rounded-[12px] bg-[var(--bg-primary)] p-1 text-[14px]";

export const menuItemClass =
  "easel-hover flex min-h-[30px] cursor-pointer select-none items-center gap-2 rounded-[8px] px-2 outline-none data-[highlighted]:bg-[var(--bg-hover)] data-[disabled]:pointer-events-none data-[disabled]:opacity-40";

export function MenuContent({
  children,
  className,
  align = "start",
  sideOffset = 4,
  collisionPadding = 12,
  ...props
}: DropdownMenu.DropdownMenuContentProps) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(menuContentClass, className)}
        style={{
          boxShadow: "var(--shadow-popover)",
          maxHeight: "min(70vh, var(--radix-dropdown-menu-content-available-height))",
        }}
        {...props}
      >
        {children}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
}

function MenuItemBody({
  icon,
  children,
  description,
  trailing,
}: {
  icon?: ReactNode;
  children: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <>
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 py-1">
        <span className="block truncate">{children}</span>
        {description ? (
          <span className="mt-0.5 block text-[12px] leading-[16px] text-[var(--text-secondary)]">
            {description}
          </span>
        ) : null}
      </span>
      {trailing}
    </>
  );
}

export function MenuItem({
  children,
  icon,
  shortcut,
  description,
  destructive,
  className,
  ...props
}: DropdownMenu.DropdownMenuItemProps & {
  icon?: ReactNode;
  shortcut?: string;
  description?: ReactNode;
  destructive?: boolean;
}) {
  return (
    <DropdownMenu.Item
      className={cn(
        menuItemClass,
        destructive ? "text-[var(--danger)]" : "text-[var(--text-primary)]",
        className,
      )}
      {...props}
    >
      <MenuItemBody
        icon={icon}
        description={description}
        trailing={
          shortcut ? (
            <span className="ml-3 shrink-0 text-[12px] text-[var(--text-tertiary)]">
              {formatCombo(shortcut)}
            </span>
          ) : null
        }
      >
        {children}
      </MenuItemBody>
    </DropdownMenu.Item>
  );
}

export function MenuCheckboxItem({
  children,
  checked,
  onCheckedChange,
  icon,
  description,
}: {
  children: ReactNode;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  icon?: ReactNode;
  description?: ReactNode;
}) {
  return (
    <DropdownMenu.CheckboxItem
      checked={checked}
      onCheckedChange={onCheckedChange}
      onSelect={(e) => e.preventDefault()}
      className={cn(menuItemClass, "text-[var(--text-primary)]")}
    >
      <MenuItemBody
        icon={icon}
        description={description}
        trailing={
          <DropdownMenu.ItemIndicator className="ml-2 shrink-0">
            <Check size={14} className="text-[var(--text-secondary)]" />
          </DropdownMenu.ItemIndicator>
        }
      >
        {children}
      </MenuItemBody>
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
      className={cn(menuItemClass, "text-[var(--text-primary)]")}
    >
      <span className="min-w-0 flex-1 truncate py-1">{children}</span>
      <DropdownMenu.ItemIndicator className="ml-2 shrink-0">
        <Check size={14} className="text-[var(--text-secondary)]" />
      </DropdownMenu.ItemIndicator>
    </DropdownMenu.RadioItem>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu.Label className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
      {children}
    </DropdownMenu.Label>
  );
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="my-1 h-px bg-[var(--border)]" />;
}

export function MenuSubTrigger({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <DropdownMenu.SubTrigger
      className={cn(
        menuItemClass,
        "text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]",
      )}
    >
      <MenuItemBody
        icon={icon}
        trailing={<ChevronRight size={14} className="ml-2 shrink-0 text-[var(--text-tertiary)]" />}
      >
        {children}
      </MenuItemBody>
    </DropdownMenu.SubTrigger>
  );
}

export function MenuSubContent({
  children,
  className,
}: { children: ReactNode; className?: string }) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.SubContent
        sideOffset={4}
        collisionPadding={12}
        className={cn(menuContentClass, className)}
        style={{
          boxShadow: "var(--shadow-popover)",
          maxHeight: "min(70vh, var(--radix-dropdown-menu-content-available-height))",
        }}
      >
        {children}
      </DropdownMenu.SubContent>
    </DropdownMenu.Portal>
  );
}
