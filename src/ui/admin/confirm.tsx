"use client";

import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useState } from "react";

/** Field label used in the admin console's dialogs and forms. */
export const adminLabelClass = "mb-1 block text-[13px] font-medium";

/**
 * The console's own confirmation: like `useConfirm()`, but it can ask for a reason, which is
 * recorded in the audit log, and it stays open with the error when the request fails.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive,
  reasonLabel,
  reasonPlaceholder,
  reasonHint,
  minReason = 3,
  confirmDisabled,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  /** The line under the reason; by default it says the reason goes in the audit log. */
  reasonHint?: string;
  minReason?: number;
  /** Holds the confirming button back while fields passed as children are incomplete. */
  confirmDisabled?: boolean;
  onConfirm: (reason: string) => Promise<void>;
  children?: ReactNode;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = (!reasonLabel || reason.trim().length >= minReason) && !confirmDisabled;

  const changeOpen = (next: boolean) => {
    if (!next) {
      setReason("");
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    if (busy || !valid) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      changeOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent
        maxWidth={440}
        // The reason box when there is one, else the confirming button, so Enter (or
        // Ctrl+Enter in the reason) does it and Escape cancels.
        onOpenAutoFocus={(event) => {
          const root = event.currentTarget as HTMLElement;
          const target =
            root.querySelector<HTMLElement>("textarea, input:not([type=hidden])") ??
            root.querySelector<HTMLElement>("[data-confirm]");
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
      >
        <DialogHeader title={title} description={description} />
        <DialogBody>
          {children}
          {reasonLabel ? (
            <div>
              <label htmlFor={`${id}-reason`} className={adminLabelClass}>
                {reasonLabel}
              </label>
              <Textarea
                id={`${id}-reason`}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                placeholder={reasonPlaceholder ?? "Why are you doing this?"}
                aria-describedby={minReason > 0 ? `${id}-hint` : undefined}
              />
              {minReason > 0 ? (
                <p id={`${id}-hint`} className="mt-1 text-[12px] text-[var(--text-tertiary)]">
                  {reasonHint ?? `Recorded in the audit log. At least ${minReason} characters.`}
                </p>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <p
              role="alert"
              className="mt-3 rounded-[8px] bg-[var(--color-bg-red)] px-3 py-2 text-[13px] text-[var(--danger-text)]"
            >
              {error}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => changeOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            data-confirm
            variant={destructive ? "dangerFill" : "primary"}
            onClick={submit}
            loading={busy}
            disabled={!valid}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function useAdminAction() {
  const router = useRouter();
  const { toast } = useToast();
  return async (
    run: () => Promise<unknown>,
    success: string,
    options: { refresh?: boolean } = {},
  ) => {
    try {
      await run();
      toast(success, { tone: "success" });
      if (options.refresh !== false) router.refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Something went wrong. Try again.", { tone: "error" });
      throw e;
    }
  };
}
