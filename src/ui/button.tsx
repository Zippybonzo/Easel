"use client";

import { cn } from "@/lib/cn";
import { Loader2 } from "@/ui/icons";
import { Slot } from "@radix-ui/react-slot";
import { type VariantProps, cva } from "class-variance-authority";
import { forwardRef } from "react";

const button = cva(
  "easel-hover easel-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium disabled:opacity-40 disabled:pointer-events-none select-none",
  {
    variants: {
      variant: {
        default:
          "text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
        primary:
          "bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)] active:brightness-95",
        softPrimary:
          "bg-[var(--accent-bg)] text-[var(--accent-text)] hover:bg-[var(--accent-bg-hover)] active:brightness-95",
        dangerFill: "bg-[var(--danger-fill)] text-white hover:opacity-85 active:opacity-70",
        outline:
          "border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
        subtle:
          "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
        danger: "text-[var(--danger-text)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
        ghost: "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
      },
      size: {
        xs: "h-6 px-1.5 text-[12px] rounded-[6px]",
        sm: "h-7 px-2 text-[14px] rounded-[6px]",
        md: "h-8 px-2.5 text-[14px] rounded-[6px]",
        lg: "h-9 px-3 text-[14px] rounded-[8px]",
        icon: "h-7 w-7 rounded-[6px]",
        iconSm: "h-6 w-6 rounded-[6px]",
      },
    },
    defaultVariants: { variant: "default", size: "md" },
  },
);

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof button> & {
    asChild?: boolean;
    /** Shows a spinner before the label and blocks clicks while work is in flight. */
    loading?: boolean;
  };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, type, loading, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const busy = !!loading && !asChild;
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? "button")}
        className={cn(button({ variant, size }), busy && "disabled:opacity-70", className)}
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {busy ? <Loader2 size={14} className="easel-spin shrink-0" aria-hidden /> : null}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";

export { button as buttonVariants };

export const iconButtonClass =
  "easel-hover easel-press flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)] disabled:pointer-events-none disabled:opacity-40";

export const iconButtonSmClass =
  "easel-hover easel-press flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] disabled:pointer-events-none disabled:opacity-40";
