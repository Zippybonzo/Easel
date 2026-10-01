"use client";

import { cn } from "@/lib/cn";
import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { menuContentClass, menuItemClass } from "./menu";

export const ContextMenu = ContextMenuPrimitive.Root;
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;
export const ContextMenuSub = ContextMenuPrimitive.Sub;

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
        className={cn(menuContentClass, "text-[13px]", className)}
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

export function ContextMenuItem({
  children,
  icon,
  shortcut,
  destructive,
  className,
  onSelect,
}: {
  children: ReactNode;
  icon?: ReactNode;
  shortcut?: string;
  destructive?: boolean;
  className?: string;
  onSelect?: () => void;
}) {
  return (
    <ContextMenuPrimitive.Item
      onSelect={onSelect}
      className={cn(
        menuItemClass,
        destructive ? "text-[var(--danger)]" : "text-[var(--text-primary)]",
        className,
      )}
    >
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut ? (
        <span className="ml-3 shrink-0 text-[12px] text-[var(--text-tertiary)]">{shortcut}</span>
      ) : null}
    </ContextMenuPrimitive.Item>
  );
}

export function ContextMenuLabel({ children }: { children: ReactNode }) {
  return (
    <ContextMenuPrimitive.Label className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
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
}: { children: ReactNode; icon?: ReactNode }) {
  return (
    <ContextMenuPrimitive.SubTrigger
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
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ChevronRight size={14} className="ml-2 shrink-0 text-[var(--text-tertiary)]" />
    </ContextMenuPrimitive.SubTrigger>
  );
}

export function ContextMenuSubContent({ children }: { children: ReactNode }) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.SubContent
        collisionPadding={12}
        className={cn(menuContentClass, "text-[13px]")}
        style={{ boxShadow: "var(--shadow-popover)" }}
      >
        {children}
      </ContextMenuPrimitive.SubContent>
    </ContextMenuPrimitive.Portal>
  );
}
