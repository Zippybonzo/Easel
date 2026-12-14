import { FEATURES, type PlanDto, formatPrice, formatQuota } from "@/server/plans/catalog";
import { ArrowRight, Check, Lock } from "@/ui/icons";

const LIMITS = ["maxMembers", "storageBytes", "maxPages", "maxGuests"] as const;
const LIMIT_LABEL = {
  maxMembers: "Members",
  storageBytes: "Storage",
  maxPages: "Pages",
  maxGuests: "Guests",
} as const;

/** The plans, read from the same table the app enforces. No checkout: paid plans are requested after signing in. */
export function Pricing({ plans, signInHref }: { plans: PlanDto[]; signInHref: string }) {
  const shown = plans.filter((p) => p.isPublic);
  return (
    <section id="pricing" className="mk-band" aria-labelledby="mk-pricing-title">
      <h2 id="mk-pricing-title" className="mk-h2 mk-center" data-reveal>
        Plans that grow with your team.
      </h2>
      <p className="mk-body mk-center mk-pricing-note" data-reveal>
        Start free. Payments aren’t switched on yet, so you ask for a plan from your workspace
        settings and we move you over. Self-hosting? Every feature is on and nothing is capped.
      </p>
      <div className="mk-pricing" data-reveal>
        {shown.map((plan) => (
          <article
            key={plan.id}
            className="mk-plan"
            data-featured={plan.id === "pro"}
            aria-label={`${plan.name} plan`}
          >
            <h3 className="mk-h3">{plan.name}</h3>
            <p className="mk-plan-tag">{plan.tagline}</p>
            <p className="mk-plan-price">
              {formatPrice(plan.priceCents)}
              <span>
                {plan.priceCents
                  ? " per member, per month"
                  : plan.priceCents === 0
                    ? " forever"
                    : ""}
              </span>
            </p>
            <ul className="mk-plan-limits">
              {LIMITS.map((key) => (
                <li key={key}>
                  <span>{LIMIT_LABEL[key]}</span>
                  <strong>{formatQuota(key, plan.quotas[key])}</strong>
                </li>
              ))}
            </ul>
            <ul className="mk-plan-features">
              {FEATURES.map((f) => {
                const on = (plan.features as string[]).includes(f.key);
                return (
                  <li key={f.key} data-on={on}>
                    {on ? <Check size={14} aria-hidden /> : <Lock size={13} aria-hidden />}
                    <span>
                      {f.label}
                      <span className="sr-only">{on ? " included" : " not included"}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <a href={signInHref} className="mk-btn mk-plan-cta" data-quiet={plan.id !== "pro"}>
              {plan.priceCents === 0
                ? "Get started"
                : plan.priceCents == null
                  ? "Talk to us"
                  : `Request ${plan.name}`}
              <ArrowRight size={16} aria-hidden />
            </a>
          </article>
        ))}
      </div>
    </section>
  );
}
