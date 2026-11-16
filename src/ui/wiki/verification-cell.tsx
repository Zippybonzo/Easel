"use client";

import {
  type VerificationExpiryOption,
  type VerificationValue,
  verificationStatus,
} from "@/database/properties/verification";
import { cn } from "@/lib/cn";
import { BadgeCheck, ShieldAlert, Trash2 } from "@/ui/icons";
import { useState } from "react";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "../popover";
import { useToast } from "../toast";
import {
  CustomDateDialog,
  ExpiryList,
  formatVerificationDate,
  unverifyPage,
  verificationRowClass,
  verifyPage,
} from "./verification";

export function VerificationCell({
  pageId,
  value,
  readOnly,
  onChanged,
}: {
  pageId: string;
  value: VerificationValue;
  readOnly?: boolean;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [customOpen, setCustomOpen] = useState(false);
  const status = verificationStatus(value);
  const verify = async (option: VerificationExpiryOption, date?: string) => {
    try {
      await verifyPage(pageId, option, date);
      onChanged();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn’t verify the page", { tone: "error" });
    }
  };

  const display =
    status === "unverified" ? (
      <span className="text-[14px] text-[var(--text-tertiary)]">Unverified</span>
    ) : (
      <span
        className={cn(
          "inline-flex h-5 min-w-0 max-w-full items-center gap-1 whitespace-nowrap rounded-[4px] px-1.5 text-[12px] font-medium",
          status === "expired"
            ? "bg-[var(--color-bg-orange)] text-[var(--color-text-orange)]"
            : "bg-[var(--color-bg-blue)] text-[var(--color-text-blue)]",
        )}
      >
        {status === "expired" ? (
          <ShieldAlert size={14} aria-hidden className="shrink-0" />
        ) : (
          <BadgeCheck size={14} aria-hidden className="shrink-0" />
        )}
        <span className="truncate">
          {status === "expired"
            ? "Expired"
            : value?.expiresAt
              ? `Verified until ${formatVerificationDate(value.expiresAt)}`
              : "Verified"}
        </span>
      </span>
    );

  if (readOnly) return <div className="flex min-h-[24px] items-center">{display}</div>;

  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex min-h-[24px] w-full min-w-0 items-center rounded-[4px] text-left"
          >
            {display}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[220px] p-1">
          <ExpiryList onChoose={(option) => verify(option)} onCustom={() => setCustomOpen(true)} />
          {status !== "unverified" ? (
            <>
              <div className="-mx-1 my-1 h-px bg-[var(--border)]" />
              <PopoverClose asChild>
                <button
                  type="button"
                  className={cn(verificationRowClass, "text-[var(--danger)]")}
                  onClick={async () => {
                    try {
                      await unverifyPage(pageId);
                      onChanged();
                    } catch (error) {
                      toast(
                        error instanceof Error ? error.message : "Couldn’t remove the verification",
                        { tone: "error" },
                      );
                    }
                  }}
                >
                  <Trash2 size={15} aria-hidden className="shrink-0" />
                  Remove verification
                </button>
              </PopoverClose>
            </>
          ) : null}
        </PopoverContent>
      </Popover>
      <CustomDateDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        onPick={(date) => verify("custom", date)}
      />
    </>
  );
}
