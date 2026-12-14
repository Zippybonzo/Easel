"use client";

import { FEATURES, type PlanDto, formatPrice, formatQuota } from "@/server/plans/catalog";
import { Button } from "@/ui/button";
import { Check, Lock } from "@/ui/icons";

const HEADLINE_LIMITS = ["maxMembers", "storageBytes", "maxPages", "maxGuests"] as const;

/** Plans side by side: price, the limits people care about, and what each one unlocks. */
export function PlanCards({
  plans,
  currentId,
  pendingPlanId,
  canRequest,
  onRequest,
}: {
  plans: PlanDto[];
  currentId: string;
  /** The plan an open upgrade request asks for, if any. */
  pendingPlanId?: string | null;
  canRequest: boolean;
  onRequest: (plan: PlanDto) => void;
}) {
  const current = plans.find((p) => p.id === currentId);
  return (
    <div className="easel-plan-grid">
      {plans.map((plan, i) => {
        const isCurrent = plan.id === currentId;
        const isUpgrade = !current || plan.sortOrder > current.sortOrder;
        return (
          <article
            key={plan.id}
            className="easel-plan-card"
            style={{ "--i": i } as React.CSSProperties}
            data-current={isCurrent}
            data-featured={plan.id === "pro" && !isCurrent}
            aria-label={`${plan.name} plan`}
          >
            <header>
              <div className="flex items-center gap-2">
                <h4 className="text-[15px] font-semibold">{plan.name}</h4>
                {isCurrent ? (
                  <span className="rounded-full bg-[var(--accent-bg)] px-2 py-px text-[11px] font-medium text-[var(--accent-text)]">
                    Current
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 min-h-[32px] text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
                {plan.tagline}
              </p>
            </header>
            <div>
              <div className="easel-plan-price">{formatPrice(plan.priceCents)}</div>
              <div className="text-[12px] text-[var(--text-tertiary)]">
                {plan.priceCents
                  ? "per member, per month"
                  : plan.priceCents === 0
                    ? "forever"
                    : "tailored to you"}
              </div>
            </div>
            <ul className="flex flex-col gap-1.5 border-t border-[var(--border)] pt-3">
              {HEADLINE_LIMITS.map((key) => (
                <li key={key} className="flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="text-[var(--text-secondary)]">
                    {key === "storageBytes"
                      ? "Storage"
                      : key === "maxPages"
                        ? "Pages"
                        : key === "maxMembers"
                          ? "Members"
                          : "Guests"}
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatQuota(key, plan.quotas[key])}
                  </span>
                </li>
              ))}
            </ul>
            <ul className="flex flex-1 flex-col gap-1.5 border-t border-[var(--border)] pt-3">
              {FEATURES.map((f) => {
                const on = (plan.features as string[]).includes(f.key);
                return (
                  <li key={f.key} className="easel-plan-feature" data-on={on}>
                    {on ? (
                      <Check
                        size={14}
                        aria-hidden
                        className="mt-0.5 shrink-0 text-[var(--color-text-green)]"
                      />
                    ) : (
                      <Lock size={13} aria-hidden className="mt-0.5 shrink-0" />
                    )}
                    <span>
                      {f.label}
                      <span className="sr-only">{on ? " included" : " not included"}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
            {isCurrent ? (
              <Button variant="outline" disabled>
                Your plan
              </Button>
            ) : pendingPlanId === plan.id ? (
              <Button variant="softPrimary" disabled>
                Requested
              </Button>
            ) : isUpgrade ? (
              <Button
                variant={plan.id === "pro" ? "primary" : "outline"}
                disabled={!canRequest}
                onClick={() => onRequest(plan)}
                title={canRequest ? undefined : "Only workspace admins can request a plan"}
              >
                {plan.priceCents == null ? "Talk to us" : `Request ${plan.name}`}
              </Button>
            ) : (
              <Button variant="subtle" disabled={!canRequest} onClick={() => onRequest(plan)}>
                Request downgrade
              </Button>
            )}
          </article>
        );
      })}
    </div>
  );
}
