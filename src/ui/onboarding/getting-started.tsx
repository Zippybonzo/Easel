"use client";

import { cn } from "@/lib/cn";
import {
  ONBOARDING_STEPS,
  type OnboardingPrefs,
  type OnboardingStep,
  allStepsDone,
  doneCount,
  isChecklistVisible,
  nextStep,
  starterPageId,
} from "@/lib/onboarding";
import { Check, EyeOff, ListChecks, MoreHorizontal } from "@/ui/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "../app/providers";
import { Button, iconButtonSmClass } from "../button";
import { SketchDefsOnce } from "../marketing/sketch-defs-once";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../menu";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { useToast } from "../toast";
import { type CoachCloseReason, CoachMark } from "./coach-mark";
import { AllSetArt, ChecklistEaselArt } from "./illustrations";
import { stepCopy } from "./steps";
import { hideOnboarding, showOnboarding, useOnboarding } from "./use-onboarding";
import "./onboarding.css";

const TOTAL = ONBOARDING_STEPS.length;
const FLASH_MS = 2000;
const ALL_SET_MS = 4000;
/** Matches --dur-collapse; a timer, so nothing waits for an animation to end. */
const COLLAPSE_MS = 180;

const RING_R = 6;
const RING_C = 2 * Math.PI * RING_R;

const rowClass =
  "easel-sidebar-row easel-hover relative flex w-full min-w-0 cursor-pointer select-none items-center gap-2 rounded-[6px] px-1 text-left text-[14px] text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)] focus-visible:outline-offset-[-2px] data-[state=open]:bg-[var(--sidebar-hover)]";

function ProgressRing({ done }: { done: number }) {
  if (done >= TOTAL) return <StepCheck done />;
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden className="-rotate-90">
      <circle cx={8} cy={8} r={RING_R} fill="none" stroke="var(--border-strong)" strokeWidth={2} />
      <circle
        className="easel-onboarding-progress"
        cx={8}
        cy={8}
        r={RING_R}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={2}
        strokeDasharray={RING_C}
        strokeDashoffset={RING_C * (1 - done / TOTAL)}
      />
    </svg>
  );
}

function StepCheck({ done }: { done: boolean }) {
  return (
    <span className="easel-onboarding-check" data-done={done} aria-hidden>
      {done ? <Check size={14} className="easel-check text-white" /> : null}
    </span>
  );
}

/**
 * The getting-started card at the bottom of the sidebar, above New chat and New page (and so also
 * in the phone drawer). One quiet row with a progress ring; its popover lists the steps, each done
 * by actually doing it anywhere in the app, each with a "Show me".
 */
export function GettingStarted({
  initial,
  onCloseDrawer,
}: {
  /** The server copy carried by the sidebar tree. */
  initial?: OnboardingPrefs;
  /** Phones: closes the drawer so a coach mark can point at the page. */
  onCloseDrawer?: () => void;
}) {
  const { user, workspace } = useWorkspace();
  const prefs = useOnboarding(user.id, initial);
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [tour, setTour] = useState<OnboardingStep | null>(null);
  const [flash, setFlash] = useState<OnboardingStep | null>(null);
  const [phase, setPhase] = useState<"idle" | "all-set" | "leaving" | "gone">("idle");
  const [announcement, setAnnouncement] = useState("");
  const [mounted, setMounted] = useState(false);
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const firstShowMe = useRef<HTMLButtonElement | null>(null);
  const seen = useRef<Set<OnboardingStep> | null>(null);
  const keepFocus = useRef(false);
  const focusAfterHide = useRef<HTMLElement | null>(null);

  useEffect(() => setMounted(true), []);

  const visible = isChecklistVisible(prefs);
  const done = prefs ? doneCount(prefs) : 0;

  // Notice newly done steps: advance the ring, name the step for a moment, announce it.
  useEffect(() => {
    if (!prefs) return;
    const now = new Set(ONBOARDING_STEPS.filter((step) => prefs.steps[step]));
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    const fresh = ONBOARDING_STEPS.filter((step) => now.has(step) && !before.has(step));
    const step = fresh[fresh.length - 1];
    if (!step || !prefs.startedAt || prefs.dismissedAt) return;
    if (allStepsDone(prefs)) {
      setOpen(false);
      setFlash(null);
      setPhase((p) => (p === "idle" ? "all-set" : p));
      setAnnouncement("You’re all set. Every getting started step is done.");
      return;
    }
    setFlash(step);
    setAnnouncement(`${stepCopy(step).done}. ${doneCount(prefs)} of ${TOTAL} done.`);
  }, [prefs]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (phase === "idle" || phase === "gone") return;
    const timer = setTimeout(
      () => setPhase(phase === "all-set" ? "leaving" : "gone"),
      phase === "all-set" ? ALL_SET_MS : COLLAPSE_MS,
    );
    return () => clearTimeout(timer);
  }, [phase]);

  // A step done while its mark is open ends the walkthrough.
  useEffect(() => {
    if (tour && prefs?.steps[tour]) setTour(null);
  }, [prefs, tour]);

  const showMe = (step: OnboardingStep) => {
    keepFocus.current = true;
    setOpen(false);
    setTour(step);
  };

  const endTour = useCallback((_reason: CoachCloseReason) => setTour(null), []);

  // The card goes away, so focus moves on to the workspace row at the top of the sidebar, which
  // is also where "Show getting started" lives. No Undo: a toast with an action stays until
  // dismissed, and this one would sit over the New chat and New page buttons.
  const hide = () => {
    const header = rowRef.current?.closest("aside")?.querySelector(".easel-sidebar-header");
    focusAfterHide.current =
      header?.querySelector<HTMLElement>("button[aria-haspopup='menu']:not([data-onboarding])") ??
      null;
    keepFocus.current = true;
    setOpen(false);
    hideOnboarding();
    toast("Getting started is hidden. Show it again from the workspace menu.");
  };

  if (!prefs?.startedAt) return null;

  const showCard = phase === "all-set" || phase === "leaving" || (visible && phase !== "gone");
  const next = nextStep(prefs);
  const pageId = starterPageId(prefs, workspace.id);

  return (
    <>
      {showCard ? (
        <div className="easel-onboarding mb-1" data-phase={phase}>
          <div>
            {phase === "all-set" || phase === "leaving" ? (
              <div className="rounded-[6px] px-1 py-1.5">
                <div className="easel-conjure mb-1 flex justify-center">
                  <AllSetArt className="h-[64px] w-auto" />
                </div>
                <div className="flex items-start gap-2">
                  <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center">
                    <ProgressRing done={TOTAL} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium leading-5 text-[var(--text-primary)]">
                      You’re all set
                    </span>
                    <span className="block text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
                      Your Getting started page stays in Private.
                    </span>
                  </span>
                </div>
              </div>
            ) : (
              <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                  <button ref={rowRef} type="button" className={rowClass}>
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <ProgressRing done={done} />
                    </span>
                    {flash ? (
                      <span
                        key={flash}
                        className="easel-onboarding-flash flex min-w-0 flex-1 items-center gap-1 text-[var(--text-primary)]"
                      >
                        <Check size={14} className="shrink-0 text-[var(--accent)]" aria-hidden />
                        <span className="truncate">{stepCopy(flash).done}</span>
                      </span>
                    ) : (
                      <span className="min-w-0 flex-1 truncate">Get started</span>
                    )}
                    <span className="shrink-0 pr-1 text-[12px] tabular-nums text-[var(--text-secondary)]">
                      {done} of {TOTAL}
                    </span>
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="top"
                  align="start"
                  sideOffset={6}
                  className="w-[300px] p-1"
                  aria-label="Get started"
                  onOpenAutoFocus={(event) => {
                    if (!firstShowMe.current) return;
                    event.preventDefault();
                    firstShowMe.current.focus();
                  }}
                  onCloseAutoFocus={(event) => {
                    if (!keepFocus.current) return;
                    keepFocus.current = false;
                    event.preventDefault();
                  }}
                  onEscapeKeyDown={(event) => event.stopPropagation()}
                >
                  <div className="flex h-[88px] items-center justify-center rounded-[6px] bg-[var(--bg-secondary)]">
                    <ChecklistEaselArt className="h-[80px] w-auto" />
                  </div>
                  <div className="mt-1 flex h-[30px] items-center gap-2 pl-2">
                    <span className="flex-1 text-[14px] font-semibold">Get started</span>
                    <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                      {done} of {TOTAL}
                    </span>
                    <Menu>
                      <MenuTrigger asChild>
                        <button
                          type="button"
                          data-onboarding
                          className={cn(iconButtonSmClass, "text-[var(--text-tertiary)]")}
                          aria-label="Getting started options"
                        >
                          <MoreHorizontal size={14} />
                        </button>
                      </MenuTrigger>
                      <MenuContent
                        align="end"
                        onCloseAutoFocus={(event) => {
                          const next = focusAfterHide.current;
                          if (!next) return;
                          event.preventDefault();
                          focusAfterHide.current = null;
                          requestAnimationFrame(() => next.focus({ preventScroll: true }));
                        }}
                      >
                        <MenuItem icon={<EyeOff size={15} />} onSelect={hide}>
                          Hide getting started
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  </div>
                  <ul className="flex flex-col pb-1" aria-label="Steps">
                    {ONBOARDING_STEPS.map((step) => {
                      const copy = stepCopy(step);
                      const isDone = !!prefs.steps[step];
                      return (
                        <li
                          key={step}
                          className="group flex items-start gap-2.5 rounded-[6px] px-2 py-1.5"
                        >
                          <span className="mt-px">
                            <StepCheck done={isDone} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              className={cn(
                                "block text-[14px] leading-5",
                                isDone && "text-[var(--text-secondary)]",
                              )}
                            >
                              {isDone ? <span className="sr-only">Done: </span> : null}
                              {copy.label}
                            </span>
                            <span className="block text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
                              {copy.hint}
                            </span>
                          </span>
                          {isDone ? null : (
                            <Button
                              ref={step === next ? firstShowMe : undefined}
                              size="xs"
                              variant={step === next ? "softPrimary" : "subtle"}
                              className={cn(
                                "mt-px shrink-0",
                                step !== next && "easel-hover-reveal",
                              )}
                              aria-label={`Show me: ${copy.label}`}
                              onClick={() => showMe(step)}
                            >
                              Show me
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </PopoverContent>
              </Popover>
            )}
          </div>
        </div>
      ) : null}
      {tour ? (
        <CoachMark
          step={tour}
          starterPageId={pageId}
          returnFocus={() => rowRef.current}
          closeDrawer={onCloseDrawer}
          onClose={endTour}
        />
      ) : null}
      <SketchDefsOnce />
      {mounted
        ? createPortal(
            <div role="status" aria-live="polite" className="sr-only">
              {announcement}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** "Show getting started", for the workspace menu, while the card is hidden and unfinished. */
export function ShowGettingStartedItem() {
  const { user } = useWorkspace();
  const prefs = useOnboarding(user.id);
  if (!prefs?.dismissedAt || !prefs.startedAt || prefs.completedAt || allStepsDone(prefs))
    return null;
  return (
    <MenuItem icon={<ListChecks size={15} />} onSelect={showOnboarding}>
      Show getting started
    </MenuItem>
  );
}
