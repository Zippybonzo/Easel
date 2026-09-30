"use client";

import {
  type VerificationExpiryOption,
  verificationExpiryOptions,
} from "@/database/properties/verification";
import { cn } from "@/lib/cn";
import { apiDelete, apiPost } from "@/lib/fetcher";
import { BadgeCheck, ShieldAlert } from "lucide-react";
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
    ? new Date(iso).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

export function verificationLabel(v: NonNullable<PageVerification>): string {
  if (v.status === "expired") return "Verification expired";
  const who = v.verifiedBy?.name ?? "a former member";
  return v.expiresAt
    ? `Verified by ${who} · until ${formatVerificationDate(v.expiresAt)}`
    : `Verified by ${who}`;
}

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
        <DialogHeader title="Verify until" description="Pick the day this verification ends." />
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
            disabled={!valid || busy}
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
            Verify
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
            className="easel-hover flex h-[30px] items-center rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
            onClick={() => (option.id === "custom" ? onCustom() : onChoose(option.id))}
          >
            {option.label}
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
      toast(error instanceof Error ? error.message : "Something went wrong");
    }
  };

  return (
    <Popover onOpenChange={(open) => !open && setReverify(false)}>
      <Tooltip
        label={label}
        description={
          verification.verifiedBy
            ? `Verified ${formatVerificationDate(verification.verifiedAt)}`
            : undefined
        }
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "easel-hover inline-flex h-[24px] max-w-full items-center gap-1 rounded-full px-2 text-[12px] font-medium",
              expired
                ? "bg-[var(--color-bg-orange)] text-[var(--color-text-orange)]"
                : "bg-[var(--accent-bg)] text-[var(--accent)]",
            )}
          >
            <Glyph size={14} className="shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent className="w-[260px] p-1.5">
        <div className="flex items-center gap-2 px-2 py-1.5">
          {verification.verifiedBy ? (
            <Avatar
              name={verification.verifiedBy.name}
              src={verification.verifiedBy.avatarUrl}
              userId={verification.verifiedBy.id}
              size={22}
            />
          ) : null}
          <div className="min-w-0 text-[13px] leading-[18px]">
            <div className="truncate font-medium">
              {expired ? "Verification expired" : "Verified page"}
            </div>
            <div className="truncate text-[var(--text-secondary)]">
              {verification.verifiedBy?.name ?? "A former member"} ·{" "}
              {formatVerificationDate(verification.verifiedAt)}
            </div>
            <div className="truncate text-[var(--text-secondary)]">
              {verification.expiresAt
                ? `${expired ? "Expired" : "Expires"} ${formatVerificationDate(verification.expiresAt)}`
                : "Does not expire"}
            </div>
          </div>
        </div>
        {canVerify ? (
          <>
            <div className="my-1 h-px bg-[var(--border)]" />
            {reverify ? (
              <ExpiryList
                onCustom={onCustomDate}
                onChoose={(option) => run(() => verifyPage(pageId, option), "Page verified again")}
              />
            ) : (
              <>
                <button
                  type="button"
                  className="easel-hover flex h-[30px] w-full items-center rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                  onClick={() => setReverify(true)}
                >
                  Re-verify
                </button>
                <PopoverClose asChild>
                  <button
                    type="button"
                    className="easel-hover flex h-[30px] w-full items-center rounded-[6px] px-2 text-left text-[14px] text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                    onClick={() => run(() => unverifyPage(pageId), "Verification removed")}
                  >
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
