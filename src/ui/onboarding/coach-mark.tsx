"use client";

import type { OnboardingStep } from "@/lib/onboarding";
import { MOBILE_QUERY, useIsMobile } from "@/lib/use-media-query";
import { Button } from "@/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { StepSpot } from "./illustrations";
import { SHARE_MENU_BODY, stepCopy } from "./steps";

/**
 * "Show me": a quiet one-step walkthrough. It finds the real control (marked with
 * `data-tour="<step>"`), opening the person's Getting started page first when the control
 * lives on a page, draws a ring around it and a small card beside it. Nothing is dimmed and
 * nothing is blocked: clicking the control does what it always does and closes the mark.
 */

export type CoachCloseReason = "got-it" | "escape" | "outside" | "gone";

type Found = { el: HTMLElement; variant: "default" | "menu" };

/** `phone` targets only count on phone layouts, where the top bar keeps Share in its menu. */
const TARGETS: Record<OnboardingStep, { selector: string; variant?: "menu"; phone?: boolean }[]> = {
  search: [{ selector: '[data-tour="search"]' }],
  page: [{ selector: '[data-tour="page"]' }],
  share: [
    { selector: '[data-tour="share"]' },
    { selector: '[data-tour="share-menu"]', variant: "menu", phone: true },
  ],
  icon: [{ selector: '[data-tour="icon"]' }],
  slash: [{ selector: '[data-tour="slash"]' }],
};

/** Steps whose control only exists on a page. */
const PAGE_STEPS = new Set<OnboardingStep>(["share", "icon", "slash"]);
const PAGE_PATH = /^\/[0-9A-HJKMNP-TV-Z]{26}(?:\/|$)/;
const WAIT_ON_PAGE_MS = 1000;
const WAIT_AFTER_NAV_MS = 3000;
const NAV_TIMEOUT_MS = 10_000;
const LATE_MS = 20_000;
const RING_GAP = 4;

/** A `display: contents` wrapper has no box; the element inside it is the one on screen. */
function boxOf(node: Element): HTMLElement | null {
  if (!(node instanceof HTMLElement)) return null;
  if (getComputedStyle(node).display === "contents") {
    const child = node.firstElementChild;
    return child instanceof HTMLElement ? child : null;
  }
  return node;
}

export function isShown(el: HTMLElement | null | undefined): el is HTMLElement {
  if (!el?.isConnected || el.closest('[aria-hidden="true"], [inert]')) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return false;
  return getComputedStyle(el).visibility !== "hidden";
}

function findTarget(step: OnboardingStep): Found | null {
  const phone = window.matchMedia(MOBILE_QUERY).matches;
  for (const { selector, variant, phone: phoneOnly } of TARGETS[step]) {
    if (phoneOnly && !phone) continue;
    for (const node of document.querySelectorAll(selector)) {
      const el = boxOf(node);
      if (isShown(el)) return { el, variant: variant ?? "default" };
    }
  }
  return null;
}

function waitFor<T>(probe: () => T | null, ms: number, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = () => {
      if (signal.aborted) return resolve(null);
      const hit = probe();
      if (hit) return resolve(hit);
      if (performance.now() - start > ms) return resolve(null);
      requestAnimationFrame(tick);
    };
    tick();
  });
}

function focusInto(el: HTMLElement) {
  const focusable = el.matches("button, a[href], input, textarea, [tabindex]:not([tabindex='-1'])")
    ? el
    : el.querySelector<HTMLElement>(
        "[contenteditable='true'], button, a[href], [tabindex]:not([tabindex='-1'])",
      );
  focusable?.focus({ preventScroll: true });
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function placement(step: OnboardingStep, narrow: boolean) {
  if (step === "search" || step === "page")
    return narrow
      ? ({ side: "bottom", align: "start" } as const)
      : ({ side: "right", align: "start" } as const);
  if (step === "share") return { side: "bottom", align: "end" } as const;
  if (step === "icon") return { side: "bottom", align: "start" } as const;
  return { side: "top", align: "start" } as const;
}

export function CoachMark({
  step,
  starterPageId,
  returnFocus,
  closeDrawer,
  onClose,
}: {
  step: OnboardingStep;
  /** Where page-only steps are shown when the person is not on a page. */
  starterPageId: string | null;
  /** The checklist row, which takes focus back when the mark is dismissed. */
  returnFocus: () => HTMLElement | null;
  /** Phones: the sidebar drawer covers the page, so it closes for page-only steps. */
  closeDrawer?: () => void;
  onClose: (reason: CoachCloseReason) => void;
}) {
  const router = useRouter();
  const narrow = useIsMobile();
  const [found, setFound] = useState<Found | "missing" | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const gotItRef = useRef<HTMLButtonElement | null>(null);
  const reason = useRef<CoachCloseReason>("outside");
  const closed = useRef(false);
  const titleId = useId();
  const bodyId = useId();
  const copy = stepCopy(step);
  const target = found && found !== "missing" ? found.el : null;

  // The page header's add-icon action only shows on hover; keep it visible while pointed at.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.tourOpen = step;
    return () => {
      if (root.dataset.tourOpen === step) delete root.dataset.tourOpen;
    };
  }, [step]);

  // Find the control, opening the starter page first when the control needs a page.
  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    void (async () => {
      const onPage = () => PAGE_PATH.test(window.location.pathname);
      const needsPage = PAGE_STEPS.has(step);
      if (needsPage) closeDrawer?.();
      let hit =
        !needsPage || onPage()
          ? await waitFor(() => findTarget(step), WAIT_ON_PAGE_MS, signal)
          : null;
      const home = starterPageId ? `/${starterPageId}` : null;
      if (!hit && needsPage && home && window.location.pathname !== home && !signal.aborted) {
        router.push(home);
        const arrived = await waitFor(
          () => (window.location.pathname === home ? true : null),
          NAV_TIMEOUT_MS,
          signal,
        );
        if (arrived) hit = await waitFor(() => findTarget(step), WAIT_AFTER_NAV_MS, signal);
      } else if (!hit && !needsPage) {
        hit = await waitFor(() => findTarget(step), WAIT_AFTER_NAV_MS, signal);
      }
      if (signal.aborted) return;
      if (!hit) {
        // Show the card now; on a slow page load, point at the control once it arrives.
        setFound("missing");
        hit = await waitFor(() => findTarget(step), LATE_MS, signal);
        if (!hit || signal.aborted) return;
      }
      const rect = hit.el.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight)
        hit.el.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
      setFound(hit);
    })();
    return () => abort.abort();
  }, [step]);

  // The ring follows the control through scrolling, resizing and layout changes.
  useLayoutEffect(() => {
    const ring = ringRef.current;
    if (!target || !ring) return;
    const radius = Number.parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0;
    ring.style.borderRadius = `${Math.max(radius + RING_GAP, 6)}px`;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!target.isConnected) {
        const again = findTarget(step);
        if (again) setFound(again);
        else onClose("gone");
        return;
      }
      const r = target.getBoundingClientRect();
      const top = Math.max(r.top - RING_GAP, 2);
      const bottom = Math.min(r.bottom + RING_GAP, window.innerHeight - 2);
      const left = Math.max(r.left - RING_GAP, 2);
      const right = Math.min(r.right + RING_GAP, window.innerWidth - 2);
      ring.style.transform = `translate(${left}px, ${top}px)`;
      ring.style.width = `${Math.max(right - left, 0)}px`;
      ring.style.height = `${Math.max(bottom - top, 0)}px`;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(target);
    observer.observe(document.body);
    // Layout can move the control without a scroll or resize (a panel opening, say).
    const poll = window.setInterval(schedule, 250);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      window.clearInterval(poll);
    };
  }, [target, step]);

  // Tall controls (the page body) anchor the card to their visible top edge.
  const anchor = useMemo(() => {
    const fallback = () => {
      const row = returnFocus();
      if (isShown(row)) return row.getBoundingClientRect();
      return new DOMRect(window.innerWidth / 2 - 140, 56, 280, 0);
    };
    const rect = () => {
      if (!target) return fallback();
      const r = target.getBoundingClientRect();
      if (r.height <= 160) return r;
      return new DOMRect(r.left, Math.max(r.top, 0), Math.min(r.width, 320), 1);
    };
    return { current: { getBoundingClientRect: rect, contextElement: target ?? undefined } };
  }, [target]);

  if (!found) return null;

  const close = (why: CoachCloseReason) => {
    // Moving focus back to the checklist is itself a focus-outside; close only once.
    if (closed.current) return;
    closed.current = true;
    if (why === "got-it" || why === "escape") {
      const row = returnFocus();
      if (isShown(row)) row.focus({ preventScroll: true });
      else if (target) focusInto(target);
    }
    onClose(why);
  };

  const { side, align } = placement(step, narrow);
  const body = found !== "missing" && found.variant === "menu" ? SHARE_MENU_BODY : copy.body;

  return (
    <>
      {target
        ? createPortal(
            <div ref={ringRef} className="easel-tour-ring" data-step={step} aria-hidden />,
            document.body,
          )
        : null}
      <Popover
        open
        modal={false}
        onOpenChange={(open) => {
          if (!open) close(reason.current);
        }}
      >
        <PopoverAnchor virtualRef={anchor} />
        <PopoverContent
          side={side}
          align={align}
          sideOffset={10}
          className="easel-tour-card z-[60] w-[280px] p-3"
          aria-labelledby={titleId}
          aria-describedby={bodyId}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            gotItRef.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            // The phone drawer also closes on Escape; this press is only for the mark.
            event.stopPropagation();
            reason.current = "escape";
          }}
          onInteractOutside={() => {
            reason.current = "outside";
          }}
        >
          <div className="-mx-2 -mt-2 mb-2 flex h-[64px] items-center justify-center rounded-[8px] bg-[var(--bg-secondary)]">
            <StepSpot step={step} className="h-[52px] w-auto" />
          </div>
          <h2 id={titleId} className="text-[14px] font-semibold leading-5">
            {copy.title}
          </h2>
          <p
            id={bodyId}
            className="mt-1 text-[14px] leading-5 text-[var(--text-secondary)] [text-wrap:pretty]"
          >
            {body}
          </p>
          <div className="mt-3 flex justify-end">
            <Button
              ref={gotItRef}
              size="sm"
              variant="primary"
              onClick={() => {
                reason.current = "got-it";
                close("got-it");
              }}
            >
              Got it
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
