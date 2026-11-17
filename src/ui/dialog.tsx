"use client";

import { cn } from "@/lib/cn";
import { useIsMobile } from "@/lib/use-media-query";
import { X } from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ReactNode, useRef } from "react";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  children,
  className,
  maxWidth = 960,
  hideClose,
  fullScreenOnMobile,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: DialogPrimitive.DialogContentProps & {
  maxWidth?: number;
  hideClose?: boolean;
  /** Cover the whole viewport on phones rather than rising as a bottom sheet. */
  fullScreenOnMobile?: boolean;
}) {
  const mobile = useIsMobile();
  const returnTo = useRef<HTMLElement | null>(null);

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-40 bg-[var(--bg-overlay)]" />
      <DialogPrimitive.Content
        className={cn(
          "z-50 overflow-hidden bg-[var(--bg-primary)] outline-none",
          mobile
            ? fullScreenOnMobile
              ? "easel-drawer fixed inset-0"
              : "easel-sheet easel-sheet-grip fixed inset-x-0 bottom-0 rounded-t-[12px] pt-3"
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
        onOpenAutoFocus={(event) => {
          // Focus is still on whatever opened the dialog. Opened from a menu item, that item is
          // about to vanish, so remember the button that opened the menu instead.
          returnTo.current = opener(document.activeElement);
          onOpenAutoFocus?.(event);
          if (event.defaultPrevented) return;
          // With nothing to fill in, Radix would land on the close button and ring it the moment
          // the dialog opens. Focus the dialog itself instead: Esc and Tab still work from there.
          const content = event.currentTarget as HTMLElement | null;
          if (content && !firstFocusable(content)) {
            event.preventDefault();
            content.focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          const target = returnTo.current;
          returnTo.current = null;
          if (target?.isConnected) {
            event.preventDefault();
            target.focus({ preventScroll: true });
          }
        }}
        {...props}
      >
        {children}
        {!hideClose ? (
          <DialogPrimitive.Close
            className={cn(
              "easel-hover easel-press easel-tap-target absolute right-3 flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
              mobile && !fullScreenOnMobile ? "top-5" : "top-3",
            )}
            aria-label="Close"
            data-dialog-close=""
          >
            <X size={16} />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

const FOCUSABLE =
  "input:not([disabled]):not([type=hidden]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex='-1']), [contenteditable='true']";

/** Where focus should go back to: the element itself, or for a menu item the menu's button. */
function opener(active: Element | null): HTMLElement | null {
  let el = active instanceof HTMLElement ? active : null;
  for (let depth = 0; el && depth < 4; depth++) {
    const menu = el.closest<HTMLElement>("[role='menu']");
    if (!menu?.id) break;
    el = document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`);
  }
  return el && el !== document.body ? el : null;
}

/** The first control in a dialog other than its own close button. */
function firstFocusable(root: HTMLElement): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el.dataset.dialogClose !== undefined) continue;
    if (el.closest("[hidden],[inert]")) continue;
    return el;
  }
  return null;
}

export function DialogHeader({
  title,
  description,
}: { title: ReactNode; description?: ReactNode }) {
  return (
    <div className="border-b border-[var(--border)] px-4 py-4 pr-12 sm:px-5">
      <DialogPrimitive.Title className="text-[16px] font-semibold [text-wrap:balance]">
        {title}
      </DialogPrimitive.Title>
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
        "easel-touch-scroll max-h-[min(70dvh,calc(92dvh-9rem))] overflow-y-auto easel-scroll px-4 py-4 sm:max-h-[min(65vh,calc(85vh-9rem))] sm:px-5",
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
