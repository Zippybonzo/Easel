import type { PropertyCore } from "./registry.types";

export type VerificationValue = {
  verifiedBy: string;
  verifiedAt: string;
  expiresAt: string | null;
} | null;
export type VerificationConfig = Record<string, never>;
export type VerificationStatus = "verified" | "expired" | "unverified";

export const verificationStatuses: { id: VerificationStatus; label: string }[] = [
  { id: "verified", label: "Verified" },
  { id: "expired", label: "Expired" },
  { id: "unverified", label: "Unverified" },
];

export const verificationExpiryOptions = [
  { id: "week", label: "1 week" },
  { id: "days90", label: "90 days" },
  { id: "year", label: "1 year" },
  { id: "custom", label: "Custom date" },
  { id: "never", label: "Indefinitely" },
] as const;
export type VerificationExpiryOption = (typeof verificationExpiryOptions)[number]["id"];

const DAY_MS = 86_400_000;

export function verificationExpiry(
  option: VerificationExpiryOption,
  from: Date,
  custom?: string | null,
): string | null | undefined {
  switch (option) {
    case "week":
      return new Date(from.getTime() + 7 * DAY_MS).toISOString();
    case "days90":
      return new Date(from.getTime() + 90 * DAY_MS).toISOString();
    case "year": {
      const next = new Date(from.getTime());
      next.setUTCFullYear(next.getUTCFullYear() + 1);
      return next.toISOString();
    }
    case "never":
      return null;
    case "custom": {
      if (!custom) return undefined;
      const at = new Date(custom.length <= 10 ? `${custom}T23:59:59.999Z` : custom);
      if (Number.isNaN(at.getTime()) || at.getTime() <= from.getTime()) return undefined;
      return at.toISOString();
    }
  }
}

export function verificationStatus(
  value: VerificationValue | undefined,
  now: Date = new Date(),
): VerificationStatus {
  if (!value?.verifiedAt) return "unverified";
  if (value.expiresAt && new Date(value.expiresAt).getTime() <= now.getTime()) return "expired";
  return "verified";
}

const statusLabel = (s: VerificationStatus) =>
  verificationStatuses.find((x) => x.id === s)?.label ?? "";

const operand = (o: unknown) => String(o ?? "").toLowerCase();

export const verificationProperty: PropertyCore<VerificationConfig, VerificationValue> = {
  id: "verification",
  label: "Verification",
  icon: "BadgeCheck",
  group: "computed",
  isComputed: true,
  hasOptions: false,
  defaultConfig: () => ({}) as VerificationConfig,
  empty: () => null,
  isEmpty: (v) => !v?.verifiedAt,
  toText: (v) => statusLabel(verificationStatus(v)),
  toDate: (v) => (v?.verifiedAt ? { start: v.verifiedAt } : null),
  toNumber: (v) => (v?.verifiedAt ? new Date(v.verifiedAt).getTime() : null),
  parse: () => undefined,
  validate: (v) => ({ ok: true, value: (v ?? null) as VerificationValue }),
  serialise: (v) => ({
    json: v ?? null,
    text: verificationStatus(v),
    number: v?.verifiedAt ? new Date(v.verifiedAt).getTime() : null,
    date: v?.verifiedAt ?? null,
    dateEnd: v?.expiresAt ?? null,
  }),
  filterOperators: ["is", "is_not", "is_empty", "is_not_empty"],
  compile: (ctx) => {
    const a = `${ctx.alias}.value_text`;
    switch (ctx.operator) {
      case "is":
        return { sql: `${a} = ?`, params: [operand(ctx.operand)] };
      case "is_not":
        return { sql: `${a} <> ?`, params: [operand(ctx.operand)] };
      case "is_empty":
        return { sql: `${a} = 'unverified'`, params: [] };
      case "is_not_empty":
        return { sql: `${a} <> 'unverified'`, params: [] };
      default:
        return null;
    }
  },
  matches: (v, ctx) => {
    const status = verificationStatus(v, ctx.now);
    switch (ctx.operator) {
      case "is":
        return status === operand(ctx.operand);
      case "is_not":
        return status !== operand(ctx.operand);
      case "is_empty":
        return status === "unverified";
      case "is_not_empty":
        return status !== "unverified";
      default:
        return true;
    }
  },
  sortKey: (v) => verificationStatus(v),
  aggregations: ["none", "count_all"],
  groupKeys: (v) => {
    const status = verificationStatus(v);
    return [{ key: status, label: statusLabel(status) }];
  },
};
