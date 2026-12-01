"use client";

import { notionColors } from "@/lib/colors";
import { Check } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import type { ReactNode } from "react";

const fieldSelectClass =
  "h-8 w-full justify-between overflow-hidden bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)]";

export const NUMBER_FORMAT_OPTIONS = [
  { value: "number", label: "Number" },
  { value: "number_with_commas", label: "Number with commas" },
  { value: "percent", label: "Percent" },
  { value: "currency_gbp", label: "Pound (GBP)" },
  { value: "currency_usd", label: "Dollar (USD)" },
  { value: "currency_eur", label: "Euro (EUR)" },
  { value: "currency_jpy", label: "Yen (JPY)" },
  { value: "currency_cad", label: "Canadian dollar (CAD)" },
  { value: "currency_aud", label: "Australian dollar (AUD)" },
  { value: "ratio", label: "Ratio" },
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">{label}</span>
      {children}
    </label>
  );
}

/**
 * How a number is shown: its format, decimals, and as a bar or ring. A number property keeps its
 * format under `format`; a formula or rollup keeps it under `numberFormat`, hence `formatKey`.
 */
export function NumberDisplayFields({
  config,
  formatKey,
  onPatch,
}: {
  config: Record<string, any>;
  formatKey: "format" | "numberFormat";
  onPatch: (next: Record<string, unknown>) => void;
}) {
  const format: string = config[formatKey] ?? "number";
  const showAs: string = config.showAs ?? "number";
  // A percent is stored as a fraction, so a full bar or ring is 1 rather than 100.
  const fullAt = config.divideBy ?? (format === "percent" ? 1 : 100);
  return (
    <>
      <Field label="Number format">
        <Select
          className={fieldSelectClass}
          value={format}
          onValueChange={(next) => onPatch({ [formatKey]: next })}
          options={NUMBER_FORMAT_OPTIONS}
        />
      </Field>
      <Field label="Decimal places">
        <Select
          className={fieldSelectClass}
          value={config.precision == null ? "auto" : String(config.precision)}
          onValueChange={(v) => onPatch({ precision: v === "auto" ? null : Number(v) })}
          options={[
            { value: "auto", label: "Automatic" },
            ...[0, 1, 2, 3, 4].map((n) => ({
              value: String(n),
              label: n === 0 ? "No decimals" : `${n} decimal${n === 1 ? "" : "s"}`,
            })),
          ]}
        />
      </Field>
      <Field label="Show as">
        <Select
          className={fieldSelectClass}
          value={showAs}
          onValueChange={(next) => onPatch({ showAs: next })}
          options={[
            { value: "number", label: "Number" },
            { value: "bar", label: "Bar" },
            { value: "ring", label: "Ring" },
          ]}
        />
      </Field>
      {showAs !== "number" ? (
        <>
          <Field label="Full at">
            <Input
              type="number"
              aria-label="Value that fills the bar or ring"
              key={`${format}-${fullAt}`}
              defaultValue={fullAt}
              onBlur={(e) => onPatch({ divideBy: Number(e.target.value) || 1 })}
            />
          </Field>
          <div className="col-span-full">
            <span className="px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
              Colour
            </span>
            <div className="mt-1 flex flex-wrap gap-1.5 px-0.5">
              {notionColors.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={c === "default" ? "Default colour" : `${c} colour`}
                  aria-pressed={(config.color ?? "blue") === c}
                  onClick={() => onPatch({ color: c })}
                  className="easel-hover easel-press flex h-[22px] w-[22px] items-center justify-center rounded-full shadow-[inset_0_0_0_1px_var(--border-strong)] hover:shadow-[inset_0_0_0_1px_var(--text-tertiary)]"
                  style={{ background: `var(--color-text-${c})` }}
                >
                  {(config.color ?? "blue") === c ? (
                    <Check size={12} className="text-[var(--bg-primary)]" aria-hidden />
                  ) : null}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
