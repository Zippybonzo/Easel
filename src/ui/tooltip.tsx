"use client";

import { formatCombo } from "@/lib/keyboard";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export const TooltipProvider = ({ children }: { children: ReactNode }) => (
  <TooltipPrimitive.Provider delayDuration={400} skipDelayDuration={300}>
    {children}
  </TooltipPrimitive.Provider>
);

export function Tooltip({
  children,
  label,
  shortcut,
  description,
  side = "bottom",
  disabled,
}: {
  children: ReactNode;
  label: ReactNode;
  shortcut?: string;
  description?: string;
  side?: "top" | "bottom" | "left" | "right";
  disabled?: boolean;
}) {
  if (disabled) return <>{children}</>;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className="z-[60] max-w-[260px] rounded-[4px] bg-[#2f3437] px-2 py-1.5 text-[12px] text-white/90 easel-fade"
          style={{ boxShadow: "var(--shadow-popover)" }}
        >
          <span className="font-medium">{label}</span>
          {shortcut ? (
            <span className="ml-1.5 rounded-[3px] bg-white/15 px-1 py-0.5 text-[11px] text-white/70">
              {formatCombo(shortcut)}
            </span>
          ) : null}
          {description ? <div className="mt-0.5 text-white/60">{description}</div> : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
