"use client";

import { Input } from "@/ui/inputs";

export type Quotas = {
  storageBytes: number;
  perFileBytes: number;
  maxPages: number;
  maxMembers: number;
  maxGuests: number;
  guestInvitesPerDay: number;
  exportsPerDay: number;
  apiTokensPerUser: number;
};

const MB = 1024 ** 2;
const GB = 1024 ** 3;

export const QUOTA_FIELDS: { key: keyof Quotas; label: string; unit?: number; suffix?: string }[] =
  [
    { key: "storageBytes", label: "Storage", unit: GB, suffix: "GB" },
    { key: "perFileBytes", label: "Largest file", unit: MB, suffix: "MB" },
    { key: "maxPages", label: "Pages" },
    { key: "maxMembers", label: "Members" },
    { key: "maxGuests", label: "Guests" },
    { key: "guestInvitesPerDay", label: "Guest invites per day" },
    { key: "exportsPerDay", label: "Exports per day" },
    { key: "apiTokensPerUser", label: "API tokens per person" },
  ];

/** The form's text for each quota, in the unit it is edited in (GB, MB or a count). */
export const quotaValues = (quotas: Quotas): Record<string, string> =>
  Object.fromEntries(
    QUOTA_FIELDS.map((f) => [
      f.key,
      String(f.unit ? Math.round((quotas[f.key] / f.unit) * 100) / 100 : quotas[f.key]),
    ]),
  );

/** Back from the form's text to bytes and counts, or the first field that isn't a number. */
export function parseQuotaValues(
  values: Record<string, string>,
): { quotas: Quotas } | { error: string } {
  const out: Record<string, number> = {};
  for (const f of QUOTA_FIELDS) {
    const n = Number(values[f.key]);
    if (values[f.key]?.trim() === "" || !Number.isFinite(n) || n < 0)
      return { error: `${f.label} must be a number, zero or more.` };
    out[f.key] = Math.round(n * (f.unit ?? 1));
  }
  return { quotas: out as Quotas };
}

export function QuotaFields({
  idPrefix,
  values,
  onChange,
  columns = 4,
}: {
  idPrefix: string;
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  columns?: 2 | 4;
}) {
  return (
    <div
      className={`grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 ${columns === 4 ? "lg:grid-cols-4" : ""}`}
    >
      {QUOTA_FIELDS.map((f) => (
        <div key={f.key} className="min-w-0">
          <label htmlFor={`${idPrefix}-${f.key}`} className="mb-1 block text-[13px] font-medium">
            {f.label}
            {f.suffix ? (
              <span className="ml-1 font-normal text-[var(--text-tertiary)]">{f.suffix}</span>
            ) : null}
          </label>
          <Input
            id={`${idPrefix}-${f.key}`}
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={values[f.key]}
            onChange={(e) => onChange({ ...values, [f.key]: e.target.value })}
            className="tabular-nums"
          />
        </div>
      ))}
    </div>
  );
}
