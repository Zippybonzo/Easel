"use client";

import {
  type VerificationExpiryOption,
  type VerificationValue,
  verificationStatus,
} from "@/database/properties/verification";
import { cn } from "@/lib/cn";
import { BadgeCheck, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "../popover";
import { useToast } from "../toast";
import {
  CustomDateDialog,
  ExpiryList,
  formatVerificationDate,
  unverifyPage,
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
      toast(error instanceof Error ? error.message : "Something went wrong");
    }
  };

  const display =
    status === "unverified" ? (
      <span className="text-[var(--text-quaternary)]">Unverified</span>
    ) : (
      <span
        className={cn(
          "inline-flex h-[20px] items-center gap-1 rounded-full px-1.5 text-[12px]",
          status === "expired"
            ? "bg-[var(--color-bg-orange)] text-[var(--color-text-orange)]"
            : "bg-[var(--accent-bg)] text-[var(--accent)]",
        )}
      >
        {status === "expired" ? <ShieldAlert size={12} /> : <BadgeCheck size={12} />}
        {status === "expired" ? "Expired" : "Verified"}
        {value?.expiresAt && status === "verified" ? (
          <span className="text-[var(--text-secondary)]">
            · {formatVerificationDate(value.expiresAt)}
          </span>
        ) : null}
      </span>
    );

  if (readOnly) return <div className="flex min-h-[24px] items-center">{display}</div>;

  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="flex min-h-[24px] w-full items-center text-left">
            {display}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[200px] p-1.5">
          <ExpiryList onChoose={(option) => verify(option)} onCustom={() => setCustomOpen(true)} />
          {status !== "unverified" ? (
            <>
              <div className="my-1 h-px bg-[var(--border)]" />
              <PopoverClose asChild>
                <button
                  type="button"
                  className="easel-hover flex h-[30px] w-full items-center rounded-[6px] px-2 text-left text-[14px] text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                  onClick={async () => {
                    try {
                      await unverifyPage(pageId);
                      onChanged();
                    } catch (error) {
                      toast(error instanceof Error ? error.message : "Something went wrong");
                    }
                  }}
                >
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
