"use client";

import {
  type VerificationExpiryOption,
  verificationExpiryOptions,
} from "@/database/properties/verification";
import { cn } from "@/lib/cn";
import { apiDelete, apiPost } from "@/lib/fetcher";
import { BadgeCheck, RefreshCw, ShieldAlert, Trash2 } from "@/ui/icons";
import { useState } from "react";
import { Avatar } from "../avatar";
import { Button } from "../button";
import { Calendar, useCalendarMonth } from "../date-picker";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "../dialog";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "../popover";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { type PageVerification, refreshPageExtras } from "./use-page-extras";

export const formatVerificationDate = (iso: string | null | undefined): string =>
  iso
    ? new Date(iso).toLocaleDateString("en-US", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

export function verificationLabel(v: NonNullable<PageVerification>): string {
  if (v.status === "expired") return "Verification expired";
  return v.expiresAt ? `Verified until ${formatVerificationDate(v.expiresAt)}` : "Verified";
}

const verifiedByLine = (v: NonNullable<PageVerification>) => {
  const who = `Verified by ${v.verifiedBy?.name ?? "a former member"}`;
  return v.verifiedAt ? `${who} on ${formatVerificationDate(v.verifiedAt)}` : who;
};

/** A 28px row in the verification popovers, matching menu rows. */
export const verificationRowClass =
  "easel-hover flex min-h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]";

export async function verifyPage(
  pageId: string,
  expiry: VerificationExpiryOption,
  customDate?: string,
) {
  await apiPost(`/api/pages/${pageId}/verification`, { expiry, customDate });
  refreshPageExtras();
}

export async function unverifyPage(pageId: string) {
  await apiDelete(`/api/pages/${pageId}/verification`);
  refreshPageExtras();
}

const pad = (n: number) => String(n).padStart(2, "0");

export function CustomDateDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (date: string) => void | Promise<void>;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [month, setMonth] = useCalendarMonth(picked);
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const valid = !!picked && picked > today;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={340}>
        <DialogHeader title="Verify until" description="Pick the day the verification ends." />
        <DialogBody className="flex justify-center">
          <Calendar
            selected={picked}
            month={month}
            onMonthChange={setMonth}
            onSelect={({ y, m, d }) => setPicked(`${y}-${pad(m)}-${pad(d)}T00:00:00.000Z`)}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!valid}
            loading={busy}
            onClick={async () => {
              if (!picked) return;
              setBusy(true);
              try {
                await onPick(picked.slice(0, 10));
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            Verify page
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ExpiryList({
  onChoose,
  onCustom,
}: {
  onChoose: (option: VerificationExpiryOption) => void;
  onCustom: () => void;
}) {
  return (
    <div className="flex flex-col">
      {verificationExpiryOptions.map((option) => (
        <PopoverClose asChild key={option.id}>
          <button
            type="button"
            className={verificationRowClass}
            onClick={() => (option.id === "custom" ? onCustom() : onChoose(option.id))}
          >
            <span className="min-w-0 truncate">
              {option.id === "custom" ? `${option.label}…` : option.label}
            </span>
          </button>
        </PopoverClose>
      ))}
    </div>
  );
}

export function VerificationBadge({
  pageId,
  verification,
  canVerify,
  onCustomDate,
}: {
  pageId: string;
  verification: NonNullable<PageVerification>;
  canVerify: boolean;
  onCustomDate: () => void;
}) {
  const { toast } = useToast();
  const [reverify, setReverify] = useState(false);
  const expired = verification.status === "expired";
  const label = verificationLabel(verification);
  const Glyph = expired ? ShieldAlert : BadgeCheck;

  const run = async (action: () => Promise<void>, done: string) => {
    try {
      await action();
      toast(done);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Something went wrong", { tone: "error" });
    }
  };

  return (
    <Popover onOpenChange={(open) => !open && setReverify(false)}>
      <Tooltip label={verifiedByLine(verification)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "easel-hover inline-flex h-6 max-w-full items-center gap-1 rounded-[4px] px-2 text-[12px] font-medium hover:brightness-95 data-[state=open]:brightness-95",
              expired
                ? "bg-[var(--color-bg-orange)] text-[var(--color-text-orange)]"
                : "bg-[var(--color-bg-blue)] text-[var(--color-text-blue)]",
            )}
          >
            <Glyph size={14} aria-hidden className="shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent className="w-[260px] p-1">
        <div className="flex items-start gap-2.5 px-2 py-2">
          {verification.verifiedBy ? (
            <Avatar
              name={verification.verifiedBy.name}
              src={verification.verifiedBy.avatarUrl}
              userId={verification.verifiedBy.id}
              size={28}
              className="mt-0.5"
            />
          ) : null}
          <div className="min-w-0 text-[13px] leading-[18px]">
            <div className="truncate text-[14px] font-medium">
              {expired ? "Verification expired" : "Verified page"}
            </div>
            <div className="truncate text-[var(--text-secondary)]">
              {verification.verifiedBy?.name ?? "A former member"} ·{" "}
              {formatVerificationDate(verification.verifiedAt)}
            </div>
            <div
              className={cn(
                "truncate",
                expired ? "text-[var(--color-text-orange)]" : "text-[var(--text-secondary)]",
              )}
            >
              {verification.expiresAt
                ? `${expired ? "Expired" : "Expires"} ${formatVerificationDate(verification.expiresAt)}`
                : "Does not expire"}
            </div>
          </div>
        </div>
        {canVerify ? (
          <>
            <div className="-mx-1 my-1 h-px bg-[var(--border)]" />
            {reverify ? (
              <ExpiryList
                onCustom={onCustomDate}
                onChoose={(option) => run(() => verifyPage(pageId, option), "Page verified again")}
              />
            ) : (
              <>
                <button
                  type="button"
                  className={verificationRowClass}
                  onClick={() => setReverify(true)}
                >
                  <RefreshCw
                    size={15}
                    aria-hidden
                    className="shrink-0 text-[var(--text-secondary)]"
                  />
                  Re-verify
                </button>
                <PopoverClose asChild>
                  <button
                    type="button"
                    className={cn(verificationRowClass, "text-[var(--danger)]")}
                    onClick={() => run(() => unverifyPage(pageId), "Verification removed")}
                  >
                    <Trash2 size={15} aria-hidden className="shrink-0" />
                    Remove verification
                  </button>
                </PopoverClose>
              </>
            )}
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
