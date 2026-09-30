"use client";

import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive,
  reasonLabel,
  minReason = 3,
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
  minReason?: number;
  onConfirm: (reason: string) => Promise<void>;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = !reasonLabel || reason.trim().length >= minReason;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      setReason("");
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={440}>
        <DialogHeader title={title} description={description} />
        <DialogBody>
          {children}
          {reasonLabel ? (
            <label className="block">
              <span className="mb-1 block text-[13px] font-medium">{reasonLabel}</span>
              <Textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={`At least ${minReason} characters`}
              />
            </label>
          ) : null}
          {error ? <p className="mt-2 text-[13px] text-[var(--danger)]">{error}</p> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={destructive ? "dangerFill" : "primary"}
            onClick={submit}
            disabled={busy || !valid}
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
      toast(e instanceof Error ? e.message : "Something went wrong", { tone: "error" });
      throw e;
    }
  };
}
