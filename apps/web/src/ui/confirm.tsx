"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "./button";

export type ConfirmOptions = {
  /** The question, in a sentence: "Delete this page permanently?" */
  title: ReactNode;
  /** What happens next, when the title alone does not say it. */
  description?: ReactNode;
  /** The verb on the confirming button. Defaults to "Delete" when destructive, else "Continue". */
  confirmLabel?: string;
  cancelLabel?: string;
  /** Paints the confirming button red. On by default, because most confirmations guard a loss. */
  destructive?: boolean;
};

type Confirm = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

/**
 * Asks before something that cannot be taken back. Resolves true when the person confirms and
 * false when they cancel, press Escape or click away, so it reads like the browser's `confirm()`
 * it replaces: `if (!(await confirm({ title: "Delete this view?" }))) return;`
 */
export function useConfirm(): Confirm {
  return useContext(ConfirmContext) ?? nativeConfirm;
}

/** Outside the provider (an isolated render, a test) the browser's own dialog still asks. */
const nativeConfirm: Confirm = async ({ title, description }) => {
  if (typeof window === "undefined") return false;
  const text = [title, description].filter((part) => typeof part === "string").join("\n\n");
  return window.confirm(text || "Are you sure?");
};

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [open, setOpen] = useState(false);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const settle = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpen(false);
  }, []);

  const confirm = useCallback<Confirm>((next) => {
    // A second question while one is open answers the first with "no".
    resolver.current?.(false);
    setOptions(next);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const value = useMemo(() => confirm, [confirm]);
  // Styling defaults to destructive; focus only moves to Cancel when the caller asked for it.
  const destructive = options?.destructive ?? true;
  const focusCancel = options?.destructive === true;

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <DialogPrimitive.Root open={open} onOpenChange={(next) => (next ? null : settle(false))}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-[90] bg-[var(--bg-overlay)]" />
          <DialogPrimitive.Content
            role="alertdialog"
            aria-describedby={options?.description ? undefined : ""}
            className="easel-modal fixed left-1/2 top-1/2 z-[91] w-[calc(100vw-32px)] max-w-[340px] rounded-[12px] bg-[var(--bg-primary)] p-5"
            style={{ boxShadow: "var(--shadow-popover)", translate: "-50% -50%" }}
            // Confirms that pass `destructive: true` focus Cancel, so an Enter pressed on opening
            // can't delete at once. Others focus the confirming button, so Enter confirms.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement)
                .querySelector<HTMLButtonElement>(focusCancel ? "[data-cancel]" : "[data-confirm]")
                ?.focus();
            }}
          >
            <DialogPrimitive.Title className="text-center text-[14px] font-medium leading-[20px] [text-wrap:balance]">
              {options?.title}
            </DialogPrimitive.Title>
            {options?.description ? (
              <DialogPrimitive.Description className="mt-1.5 text-center text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
                {options.description}
              </DialogPrimitive.Description>
            ) : null}
            <div className="mt-4 flex flex-col gap-1.5">
              <Button
                data-confirm
                variant={destructive ? "dangerFill" : "primary"}
                className="w-full"
                onClick={() => settle(true)}
              >
                {options?.confirmLabel ?? (destructive ? "Delete" : "Continue")}
              </Button>
              <Button
                data-cancel
                variant="outline"
                className="w-full"
                onClick={() => settle(false)}
              >
                {options?.cancelLabel ?? "Cancel"}
              </Button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </ConfirmContext.Provider>
  );
}
