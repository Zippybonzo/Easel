"use client";

import { Input, Switch } from "@/ui/inputs";
import { useEffect, useId, useState } from "react";

const toDollars = (micros: number | null): string =>
  micros === null ? "" : String(Math.round(micros / 10_000) / 100);

/** The server's ceiling for a budget (`grantInputSchema`), so a typo can never be rejected. */
const MAX_BUDGET_MICROS = 100_000_000_000;

/**
 * A monthly budget in dollars: a switch for "limit spending" and an amount that saves when you
 * leave the field or press Enter. Null is no limit.
 */
export function BudgetField({
  micros,
  onChange,
  disabled,
  fallbackMicros = 20_000_000,
}: {
  micros: number | null;
  onChange: (micros: number | null) => void;
  disabled?: boolean;
  /** The amount filled in when the limit is first switched on. */
  fallbackMicros?: number;
}) {
  const id = useId();
  const [text, setText] = useState(toDollars(micros));
  useEffect(() => setText(toDollars(micros)), [micros]);
  const commit = () => {
    if (micros === null) return;
    // Untouched text is left alone: re-saving would round a budget that has sub-cent parts.
    if (text === toDollars(micros)) return;
    // An emptied field is not "0" (which would pause AI): put the saved amount back.
    if (!text.trim()) return setText(toDollars(micros));
    const dollars = Number(text);
    if (!Number.isFinite(dollars) || dollars < 0) return setText(toDollars(micros));
    const next = Math.min(MAX_BUDGET_MICROS, Math.round(dollars * 1_000_000));
    if (next !== micros) onChange(next);
    else setText(toDollars(micros));
  };
  return (
    <div className="flex items-center gap-3">
      <label htmlFor={`${id}-on`} className="text-[13px] text-[var(--text-secondary)]">
        Limit spending
      </label>
      <Switch
        id={`${id}-on`}
        checked={micros !== null}
        disabled={disabled}
        onCheckedChange={(on) => onChange(on ? fallbackMicros : null)}
      />
      <div className="relative w-[112px]">
        <span
          aria-hidden
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[14px] text-[var(--text-tertiary)]"
        >
          $
        </span>
        <Input
          inputMode="decimal"
          aria-label="Monthly budget in dollars"
          disabled={disabled || micros === null}
          value={text}
          placeholder="No limit"
          onChange={(e) => setText(e.target.value.replace(/[^0-9.]/g, ""))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setText(toDollars(micros));
          }}
          className="pl-6 text-right tabular-nums"
        />
      </div>
      <span className="text-[13px] text-[var(--text-tertiary)]">a month</span>
    </div>
  );
}
