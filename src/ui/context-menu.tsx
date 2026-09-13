"use client";

import { cn } from "@/lib/cn";
import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { menuContentClass } from "./menu";

export const ContextMenu = ContextMenuPrimitive.Root;
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;
export const ContextMenuSub = ContextMenuPrimitive.Sub;

export function ContextMenuContent({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        className={cn(menuContentClass, className)}
        style={{ boxShadow: "var(--shadow-popover)" }}
      >
        {children}
      </ContextMenuPrimitive.Content>
    </ContextMenuPrimitive.Portal>
  );
}

export function ContextMenuItem({
  children,
  icon,
  destructive,
  className,
  onSelect,
}: {
  children: ReactNode;
  icon?: ReactNode;
  destructive?: boolean;
  className?: string;
  onSelect?: () => void;
}) {
  return (
    <ContextMenuPrimitive.Item
      onSelect={onSelect}
      className={cn(
        "flex h-7 cursor-pointer select-none items-center gap-2 rounded-[4px] px-2 text-[13px] outline-none data-[highlighted]:bg-[var(--bg-hover)]",
        destructive ? "text-[var(--danger)]" : "text-[var(--text-primary)]",
        className,
      )}
    >
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="flex-1 truncate">{children}</span>
    </ContextMenuPrimitive.Item>
  );
}

export function ContextMenuSeparator() {
  return <ContextMenuPrimitive.Separator className="my-1.5 -mx-2 h-px bg-[var(--border)]" />;
}

export function ContextMenuSubTrigger({
  children,
  icon,
}: { children: ReactNode; icon?: ReactNode }) {
  return (
    <ContextMenuPrimitive.SubTrigger className="flex h-7 cursor-pointer select-none items-center gap-2 rounded-[4px] px-2 text-[13px] outline-none data-[highlighted]:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]">
      {icon ? (
        <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {icon}
        </span>
      ) : null}
      <span className="flex-1 truncate">{children}</span>
      <ChevronRight size={14} className="text-[var(--text-tertiary)]" />
    </ContextMenuPrimitive.SubTrigger>
  );
}

export function ContextMenuSubContent({ children }: { children: ReactNode }) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.SubContent
        className={menuContentClass}
        style={{ boxShadow: "var(--shadow-popover)" }}
      >
        {children}
      </ContextMenuPrimitive.SubContent>
    </ContextMenuPrimitive.Portal>
  );
}
