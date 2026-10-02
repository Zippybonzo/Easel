"use client";

import { formatCombo } from "@/lib/keyboard";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export const TooltipProvider = ({ children }: { children: ReactNode }) => (
  <TooltipPrimitive.Provider delayDuration={500} skipDelayDuration={500} disableHoverableContent>
    {children}
  </TooltipPrimitive.Provider>
);

export function Tooltip({
  children,
  label,
  shortcut,
  description,
  side = "bottom",
  align = "center",
  disabled,
}: {
  children: ReactNode;
  label: ReactNode;
  shortcut?: string;
  description?: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  disabled?: boolean;
}) {
  if (disabled) return <>{children}</>;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="easel-tooltip z-[60] max-w-[260px] rounded-[10px] bg-[var(--bg-tooltip)] px-2 py-1.5 text-[12px] leading-[16px] text-white/90"
          style={{ boxShadow: "var(--shadow-popover)" }}
        >
          <span className="font-medium">{label}</span>
          {shortcut ? (
            <span className="ml-1.5 rounded-[3px] bg-white/15 px-1 py-0.5 text-[11px] font-medium text-white/70">
              {formatCombo(shortcut)}
            </span>
          ) : null}
          {description ? <div className="mt-0.5 text-white/60">{description}</div> : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
