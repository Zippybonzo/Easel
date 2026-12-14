"use client";

import { ApiError, PLAN_REQUIRED_EVENT, apiGet, apiPost } from "@/lib/fetcher";
import { type PlanDto, featureLabel, formatPrice } from "@/server/plans/catalog";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Sparkles } from "@/ui/icons";
import { Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";

export type UpgradeAsk = {
  /** What the person ran into, in a sentence: "Automations isn't part of the Free plan." */
  message?: string;
  feature?: string;
  requiredPlan?: string | null;
  /** Preselect this plan. */
  planId?: string;
};

/**
 * The one place a plan wall ends: explains what is locked, names the plan that unlocks it and
 * sends the request. There is no checkout; a platform admin approves the move.
 */
export function UpgradeDialog({
  open,
  onOpenChange,
  ask,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ask: UpgradeAsk;
}) {
  const { toast } = useToast();
  const { user } = useWorkspace();
  const isAdmin = user.role === "owner" || user.role === "admin";
  const [plans, setPlans] = useState<PlanDto[] | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !isAdmin) return;
    let live = true;
    apiGet<{ plan: PlanDto; plans: PlanDto[]; pending: { toPlanId: string } | null }>(
      "/api/workspace/plan",
    )
      .then((o) => {
        if (!live) return;
        setPlans(o.plans);
        setCurrentId(o.plan.id);
        setPending(o.pending?.toPlanId ?? null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, isAdmin]);

  const target =
    plans?.find((p) => p.id === (ask.planId ?? ask.requiredPlan)) ??
    plans?.find((p) => p.id !== currentId && (p.priceCents ?? 1) > 0) ??
    null;

  const send = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost("/api/workspace/plan", {
        toPlanId: target.id,
        message: message.trim() || undefined,
        trigger: ask.feature ? `feature:${ask.feature}` : undefined,
      });
      toast(`Requested ${target.name}. We'll be in touch.`, { tone: "success" });
      setPending(target.id);
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't send the request. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={440}>
        <DialogHeader
          title={
            ask.feature ? `${featureLabel(ask.feature)} is on a higher plan` : "Upgrade your plan"
          }
          description={ask.message}
        />
        <DialogBody>
          <div className="easel-upgrade-hero" aria-hidden>
            <Sparkles size={22} />
          </div>
          {!isAdmin ? (
            <p className="text-[14px] leading-5 text-[var(--text-secondary)]">
              Ask a workspace admin to upgrade the plan. Once they do, this will just work.
            </p>
          ) : pending && target && pending === target.id ? (
            <p className="text-[14px] leading-5 text-[var(--text-secondary)]">
              You've already asked for {target.name}. We'll let you know when it's sorted.
            </p>
          ) : target ? (
            <div className="space-y-3">
              <p className="text-[14px] leading-5 [text-wrap:pretty]">
                <span className="font-medium">{target.name}</span>{" "}
                <span className="text-[var(--text-secondary)]">
                  ({formatPrice(target.priceCents)}
                  {target.priceCents ? " per member, per month" : ""}) unlocks this and raises your
                  limits. Payments aren't switched on yet, so we'll upgrade you by hand.
                </span>
              </p>
              <Textarea
                rows={3}
                value={message}
                maxLength={1000}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Anything we should know? (optional)"
                aria-label="Message with your request"
              />
              {error ? (
                <p role="alert" className="text-[13px] text-[var(--danger-text)]">
                  {error}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-[14px] text-[var(--text-secondary)]">Loading plans…</p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {isAdmin ? "Not now" : "Close"}
          </Button>
          {isAdmin && target && pending !== target.id ? (
            <Button variant="primary" onClick={send} loading={busy}>
              Request {target.name}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Opens the upgrade dialog whenever any request in the app is refused for want of a plan. */
export function UpgradeListener() {
  const [ask, setAsk] = useState<UpgradeAsk | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = (e: Event) => {
      setAsk((e as CustomEvent<UpgradeAsk>).detail ?? {});
      setOpen(true);
    };
    window.addEventListener(PLAN_REQUIRED_EVENT, on);
    return () => window.removeEventListener(PLAN_REQUIRED_EVENT, on);
  }, []);
  return ask ? <UpgradeDialog open={open} onOpenChange={setOpen} ask={ask} /> : null;
}
