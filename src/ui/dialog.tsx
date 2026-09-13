"use client";

import { cn } from "@/lib/cn";
import { useIsMobile } from "@/lib/use-media-query";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  children,
  className,
  maxWidth = 960,
  hideClose,
  fullScreenOnMobile,
  ...props
}: DialogPrimitive.DialogContentProps & {
  maxWidth?: number;
  hideClose?: boolean;
  /** Cover the whole viewport on phones rather than rising as a bottom sheet. */
  fullScreenOnMobile?: boolean;
}) {
  const mobile = useIsMobile();

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-40 bg-[var(--bg-overlay)]" />
      <DialogPrimitive.Content
        className={cn(
          "z-50 overflow-hidden bg-[var(--bg-primary)]",
          mobile
            ? fullScreenOnMobile
              ? "easel-drawer fixed inset-0"
              : "easel-sheet easel-sheet-grip fixed inset-x-0 bottom-0 rounded-t-[14px] pt-3"
            : "easel-modal fixed left-1/2 top-1/2 max-h-[85vh] w-[calc(100vw-32px)] rounded-[12px]",
          className,
        )}
        style={
          mobile
            ? {
                maxHeight: fullScreenOnMobile ? undefined : "92dvh",
                paddingTop: fullScreenOnMobile ? "var(--safe-top)" : undefined,
                paddingBottom: "var(--safe-bottom)",
                boxShadow: "var(--shadow-popover)",
              }
            : { maxWidth, boxShadow: "var(--shadow-popover)", translate: "-50% -50%" }
        }
        {...props}
      >
        {children}
        {!hideClose ? (
          <DialogPrimitive.Close
            className={cn(
              "easel-hover easel-tap-target absolute right-3 flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
              mobile && !fullScreenOnMobile ? "top-5" : "top-3",
            )}
            aria-label="Close"
          >
            <X size={16} />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({
  title,
  description,
}: { title: ReactNode; description?: ReactNode }) {
  return (
    <div className="border-b border-[var(--border)] px-4 py-4 pr-12 sm:px-5">
      <DialogPrimitive.Title className="text-[16px] font-semibold">{title}</DialogPrimitive.Title>
      {description ? (
        <DialogPrimitive.Description className="mt-1 text-[13px] text-[var(--text-secondary)]">
          {description}
        </DialogPrimitive.Description>
      ) : null}
    </div>
  );
}

export function DialogBody({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "easel-touch-scroll max-h-[70dvh] overflow-y-auto easel-scroll px-4 py-4 sm:max-h-[65vh] sm:px-5",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function DialogFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-3 sm:px-5">
      {children}
    </div>
  );
}
