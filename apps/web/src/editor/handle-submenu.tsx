"use client";

import { cn } from "@/lib/cn";
import { formatCombo } from "@/lib/keyboard";
import { Check, ChevronRight } from "@/ui/icons";
import { menuContentClass, menuItemClass } from "@/ui/menu";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { ReactNode } from "react";

/**
 * Submenus for the block handle menu.
 *
 * BlockNote renders its own `sub` menus inline inside the parent menu's popper, where the
 * parent's transform, overflow and stacking context swallow them: the trigger highlights on
 * hover and nothing opens. These are the same Radix primitives (so they join the parent menu's
 * context, closing it on select and sharing keyboard navigation) but the content is portalled
 * to the body and styled with the app's own menu classes.
 */

export function HandleSubMenu({
  label,
  icon,
  className,
  children,
}: {
  label: ReactNode;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger
        className={cn(
          menuItemClass,
          "text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]",
        )}
      >
        {icon ? (
          <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
            {icon}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRight size={14} className="ml-2 shrink-0 text-[var(--text-tertiary)]" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          sideOffset={6}
          alignOffset={-5}
          collisionPadding={12}
          className={cn(menuContentClass, "z-[400] min-w-[200px]", className)}
          style={{
            boxShadow: "var(--shadow-popover)",
            maxHeight: "min(70vh, var(--radix-dropdown-menu-content-available-height))",
          }}
        >
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

export function HandleSubItem({
  icon,
  checked,
  shortcut,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  checked?: boolean;
  /** A key combo in `formatCombo` form, shown at the end of the row. */
  shortcut?: string;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Item
      className={cn(menuItemClass, "text-[var(--text-primary)]")}
      onSelect={onSelect}
    >
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut ? (
        <span className="ml-3 shrink-0 text-[12px] text-[var(--text-tertiary)]">
          {formatCombo(shortcut)}
        </span>
      ) : null}
      {checked ? (
        <Check
          size={14}
          className="ml-2 shrink-0 text-[var(--text-secondary)]"
          aria-label="Current"
        />
      ) : null}
    </DropdownMenu.Item>
  );
}

export function HandleSubLabel({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu.Label className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
      {children}
    </DropdownMenu.Label>
  );
}

export function HandleSubSeparator() {
  return <DropdownMenu.Separator className="my-1 h-px bg-[var(--border)]" />;
}
