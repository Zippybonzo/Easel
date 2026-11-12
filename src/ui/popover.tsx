"use client";

import { cn } from "@/lib/cn";
import * as PopoverPrimitive from "@radix-ui/react-popover";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export function PopoverContent({
  className,
  align = "start",
  sideOffset = 4,
  children,
  style,
  ...props
}: PopoverPrimitive.PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={12}
        className={cn(
          "easel-popper easel-scroll z-50 overflow-y-auto overflow-x-hidden rounded-[12px] bg-[var(--bg-primary)] text-[14px]",
          className,
        )}
        style={{
          boxShadow: "var(--shadow-popover)",
          maxHeight: "min(70vh, var(--radix-popover-content-available-height))",
          // Call sites set fixed pixel widths (w-[420px] and friends); clamp
          // them so nothing overflows a narrow viewport. max-width wins over
          // width, so this needs no change at those call sites.
          maxWidth: "calc(100vw - 16px)",
          // Merged rather than replaced, so a caller's width keeps the shadow and the clamps.
          ...style,
        }}
        {...props}
      >
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}
