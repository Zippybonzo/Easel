"use client";

import { ApiError, apiDelete } from "@/lib/fetcher";
import { type PlanDto, QUOTA_META, formatPrice, formatQuota } from "@/server/plans/catalog";
import type { planOverview } from "@/server/plans/requests";
import { Button } from "@/ui/button";
import { Meter } from "@/ui/plans/meter";
import { PlanCards } from "@/ui/plans/plan-cards";
import { UpgradeDialog } from "@/ui/plans/upgrade-dialog";
import { useToast } from "@/ui/toast";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SettingsNote, SettingsSection } from "./primitives";

type Overview = Awaited<ReturnType<typeof planOverview>>;

/** Settings → Plan: where the workspace stands, and the way to ask for more. */
export function PlanSettings({ overview }: { overview: Overview }) {
  const { plan, plans, limits, usage, pending, custom } = overview;
  const router = useRouter();
  const { toast } = useToast();
  const [target, setTarget] = useState<PlanDto | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const pendingPlan = plans.find((p) => p.id === pending?.toPlanId);
  const bytes = (n: number) => formatQuota("storageBytes", n);
  const count = (n: number) => n.toLocaleString("en-US");

  const withdraw = async () => {
    setWithdrawing(true);
    try {
      await apiDelete("/api/workspace/plan");
      toast("Request withdrawn");
      router.refresh();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't withdraw the request", { tone: "error" });
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <>
      <SettingsSection
        title={`${plan.name} plan`}
        description={
          plan.priceCents ? `${formatPrice(plan.priceCents)} per member, per month` : plan.tagline
        }
      >
        {pendingPlan ? (
          <div
            role="status"
            className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[var(--accent-bg)] px-3 py-2.5 text-[13px] text-[var(--accent-text)]"
          >
            <span>
              You've asked to move to <strong>{pendingPlan.name}</strong>. We'll sort it by hand and
              let you know.
            </span>
            <Button size="sm" variant="subtle" loading={withdrawing} onClick={withdraw}>
              Withdraw
            </Button>
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
          <Meter label="Members" used={usage.members} limit={limits.maxMembers} format={count} />
          <Meter label="Pages" used={usage.pages} limit={limits.maxPages} format={count} />
          <Meter
            label="Storage"
            used={usage.storageBytes}
            limit={limits.storageBytes}
            format={bytes}
          />
          <Meter label="Guests" used={usage.guests} limit={limits.maxGuests} format={count} />
        </div>
        <div className="grid grid-cols-2 gap-x-8 sm:grid-cols-4">
          {(
            ["perFileBytes", "guestInvitesPerDay", "exportsPerDay", "apiTokensPerUser"] as const
          ).map((key) => (
            <div key={key} className="py-2.5" data-settings-row>
              <div className="text-[12px] leading-4 text-[var(--text-secondary)]">
                {QUOTA_META[key].label}
              </div>
              <div className="mt-0.5 text-[14px] font-medium leading-5 tabular-nums">
                {formatQuota(key, limits[key])}
              </div>
            </div>
          ))}
        </div>
        {custom ? (
          <SettingsNote>
            These limits were set for this workspace specifically, so they don't follow the plan.
          </SettingsNote>
        ) : null}
      </SettingsSection>

      <SettingsSection
        title="Compare plans"
        description="Payments aren't switched on yet. Ask for a plan and we'll move you over by hand."
      >
        <PlanCards
          plans={plans}
          currentId={plan.id}
          pendingPlanId={pending?.toPlanId}
          canRequest
          onRequest={setTarget}
        />
      </SettingsSection>

      {target ? (
        <UpgradeDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setTarget(null);
              router.refresh();
            }
          }}
          ask={{ planId: target.id }}
        />
      ) : null}
    </>
  );
}
