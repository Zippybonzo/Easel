"use client";

import { cn } from "@/lib/cn";
import { Slot } from "@radix-ui/react-slot";
import { type VariantProps, cva } from "class-variance-authority";
import { forwardRef } from "react";

const button = cva(
  "easel-hover inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium disabled:opacity-40 disabled:pointer-events-none select-none",
  {
    variants: {
      variant: {
        default: "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]",
        primary: "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]",
        softPrimary: "bg-[var(--accent-bg)] text-[var(--accent)] hover:bg-[rgba(35,131,226,0.18)]",
        dangerFill: "bg-[var(--danger)] text-white hover:opacity-85",
        outline:
          "border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]",
        subtle: "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
        danger: "text-[var(--danger)] hover:bg-[var(--bg-hover)]",
        ghost: "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
      },
      size: {
        xs: "h-6 px-1.5 text-[12px] rounded-[8px]",
        sm: "h-7 px-2 text-[14px] rounded-[8px]",
        md: "h-8 px-2.5 text-[14px] rounded-[8px]",
        lg: "h-9 px-3 text-[14px] rounded-[10px]",
        icon: "h-7 w-7 rounded-[10px]",
        iconSm: "h-6 w-6 rounded-[8px]",
      },
    },
    defaultVariants: { variant: "default", size: "md" },
  },
);

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof button> & { asChild?: boolean };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? "button")}
        className={cn(button({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { button as buttonVariants };

export const iconButtonClass =
  "easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] disabled:pointer-events-none disabled:opacity-40";

export const iconButtonSmClass =
  "easel-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-quaternary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]";
