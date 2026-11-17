"use client";

import { cn } from "@/lib/cn";
import { formatCombo } from "@/lib/keyboard";
import { Check, ChevronRight } from "@/ui/icons";
import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import { type ComponentPropsWithoutRef, type ElementRef, type ReactNode, forwardRef } from "react";
import { menuContentClass, menuItemClass } from "./menu";

export const ContextMenu = ContextMenuPrimitive.Root;
export const ContextMenuSub = ContextMenuPrimitive.Sub;

const TEXT_ENTRY =
  "textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=range], [type=color], [type=file], [type=image])";

/**
 * Which right-clicks keep the browser's own menu, so cut, copy, paste and
 * spell-check keep working. Text fields always do. Editable regions (the
 * editor's text, a rich composer) only do when the trigger asks for it with
 * `native="editable"`, because the page editor hosts blocks that have their own
 * menus.
 */
export function keepsNativeMenu(
  target: EventTarget | null,
  mode: "text" | "editable" | false = "text",
): boolean {
  if (!mode || !(target instanceof Element)) return false;
  if (target.closest(TEXT_ENTRY)) return true;
  return mode === "editable" && target instanceof HTMLElement && target.isContentEditable;
}

export type ContextMenuTriggerProps = ComponentPropsWithoutRef<
  typeof ContextMenuPrimitive.Trigger
> & {
  native?: "text" | "editable" | false;
};

/**
 * Opens the menu on right-click, long-press, and the keyboard's Menu key or
 * Shift+F10 (browsers send those as a `contextmenu` event to the focused
 * element). The innermost trigger wins, so a card inside a list inside the page
 * does not open two menus on top of each other.
 */
export const ContextMenuTrigger = forwardRef<ElementRef<"span">, ContextMenuTriggerProps>(
  function ContextMenuTrigger(
    { native = "text", onContextMenuCapture, onContextMenu, ...props },
    ref,
  ) {
    return (
      <ContextMenuPrimitive.Trigger
        ref={ref}
        {...props}
        onContextMenuCapture={(event) => {
          onContextMenuCapture?.(event);
          if (keepsNativeMenu(event.target, native)) event.stopPropagation();
        }}
        onContextMenu={(event) => {
          onContextMenu?.(event);
          event.stopPropagation();
        }}
      />
    );
  },
);

/** Opens the context menu of `element` as if it had been right-clicked, for keyboard users. */
export function openContextMenuAt(element: Element | null) {
  if (!element) return;
  const rect = element.getBoundingClientRect();
  element.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + Math.min(24, rect.width / 2),
      clientY: rect.top + rect.height / 2,
    }),
  );
}

export function ContextMenuContent({
  children,
  className,
  onCloseAutoFocus,
}: {
  children: ReactNode;
  className?: string;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        collisionPadding={12}
        onCloseAutoFocus={onCloseAutoFocus}
        className={cn(menuContentClass, "z-[80] min-w-[200px]", className)}
        style={{
          boxShadow: "var(--shadow-popover)",
          maxHeight: "min(70vh, var(--radix-context-menu-content-available-height))",
        }}
      >
        {children}
      </ContextMenuPrimitive.Content>
    </ContextMenuPrimitive.Portal>
  );
}

function ItemBody({
  icon,
  children,
  shortcut,
  trailing,
}: {
  icon?: ReactNode;
  children: ReactNode;
  shortcut?: string;
  trailing?: ReactNode;
}) {
  return (
    <>
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)] group-data-[danger]:text-current">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut ? (
        <span className="ml-4 shrink-0 text-[12px] text-[var(--text-tertiary)]">
          {formatCombo(shortcut)}
        </span>
      ) : null}
      {trailing}
    </>
  );
}

const itemClass = (destructive?: boolean, className?: string) =>
  cn(
    menuItemClass,
    "group",
    destructive ? "text-[var(--danger-text)]" : "text-[var(--text-primary)]",
    className,
  );

export function ContextMenuItem({
  children,
  icon,
  shortcut,
  destructive,
  disabled,
  className,
  onSelect,
}: {
  children: ReactNode;
  icon?: ReactNode;
  shortcut?: string;
  destructive?: boolean;
  disabled?: boolean;
  className?: string;
  onSelect?: (event: Event) => void;
}) {
  return (
    <ContextMenuPrimitive.Item
      onSelect={onSelect}
      disabled={disabled}
      data-danger={destructive ? "" : undefined}
      className={itemClass(destructive, className)}
    >
      <ItemBody icon={icon} shortcut={shortcut}>
        {children}
      </ItemBody>
    </ContextMenuPrimitive.Item>
  );
}

export function ContextMenuCheckboxItem({
  children,
  icon,
  shortcut,
  checked,
  disabled,
  onCheckedChange,
}: {
  children: ReactNode;
  icon?: ReactNode;
  shortcut?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      className={itemClass()}
    >
      <ItemBody
        icon={icon}
        shortcut={shortcut}
        trailing={
          <ContextMenuPrimitive.ItemIndicator className="ml-2 shrink-0">
            <Check size={14} className="text-[var(--text-secondary)]" />
          </ContextMenuPrimitive.ItemIndicator>
        }
      >
        {children}
      </ItemBody>
    </ContextMenuPrimitive.CheckboxItem>
  );
}

export function ContextMenuRadioGroup({
  value,
  onValueChange,
  children,
}: {
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <ContextMenuPrimitive.RadioGroup value={value} onValueChange={onValueChange}>
      {children}
    </ContextMenuPrimitive.RadioGroup>
  );
}

export function ContextMenuRadioItem({
  value,
  icon,
  disabled,
  children,
}: {
  value: string;
  icon?: ReactNode;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <ContextMenuPrimitive.RadioItem value={value} disabled={disabled} className={itemClass()}>
      <ItemBody
        icon={icon}
        trailing={
          <ContextMenuPrimitive.ItemIndicator className="ml-2 shrink-0">
            <Check size={14} className="text-[var(--text-secondary)]" />
          </ContextMenuPrimitive.ItemIndicator>
        }
      >
        {children}
      </ItemBody>
    </ContextMenuPrimitive.RadioItem>
  );
}

export function ContextMenuLabel({ children }: { children: ReactNode }) {
  return (
    <ContextMenuPrimitive.Label className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
      {children}
    </ContextMenuPrimitive.Label>
  );
}

export function ContextMenuSeparator() {
  return <ContextMenuPrimitive.Separator className="my-1 h-px bg-[var(--border)]" />;
}

export function ContextMenuSubTrigger({
  children,
  icon,
  disabled,
}: { children: ReactNode; icon?: ReactNode; disabled?: boolean }) {
  return (
    <ContextMenuPrimitive.SubTrigger
      disabled={disabled}
      className={cn(
        menuItemClass,
        "text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]",
      )}
    >
      <ItemBody
        icon={icon}
        trailing={<ChevronRight size={14} className="ml-2 shrink-0 text-[var(--text-tertiary)]" />}
      >
        {children}
      </ItemBody>
    </ContextMenuPrimitive.SubTrigger>
  );
}

export function ContextMenuSubContent({
  children,
  className,
}: { children: ReactNode; className?: string }) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.SubContent
        collisionPadding={12}
        sideOffset={4}
        // Lifts the submenu by its own padding so its first row lines up with the row that opened it.
        alignOffset={-4}
        className={cn(menuContentClass, "z-[80] min-w-[180px]", className)}
        style={{
          boxShadow: "var(--shadow-popover)",
          maxHeight: "min(70vh, var(--radix-context-menu-content-available-height))",
        }}
      >
        {children}
      </ContextMenuPrimitive.SubContent>
    </ContextMenuPrimitive.Portal>
  );
}
