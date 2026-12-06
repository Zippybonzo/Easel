"use client";

import { cn } from "@/lib/cn";
import { prefersReducedMotion } from "@/lib/motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Skeletons stay invisible this long (see `.easel-skeleton`), so a reveal before then is skipped. */
const SKELETON_DELAY_MS = 120;
/** Matches `.easel-reveal` in globals.css; `animationend` normally ends the wipe first. */
const REVEAL_MS = 520;
/** A skeleton mounted this soon after another unmounted continues it rather than starting over. */
const CHAIN_GAP_MS = 250;

/*
 * Loading often hands one skeleton to the next: the route's loading.tsx gives way to the page,
 * whose editor or database then covers itself with its own wireframe. Each new mount would
 * restart the 120ms grace period and the shimmer, so the wireframe would blink. Links of a
 * chain instead share one start time and offset their animations by it.
 */
let chain: { start: number; mounted: number; endedAt: number | null } | null = null;

function chainStart(now: number): number {
  const stale = !chain || (chain.mounted === 0 && now - (chain.endedAt ?? now) > CHAIN_GAP_MS);
  if (stale) chain = { start: now, mounted: 0, endedAt: now };
  return (chain as NonNullable<typeof chain>).start;
}

/**
 * When this skeleton's loading sequence began (performance.now()), and a ref that sets the
 * `--skeleton-delay` its `.easel-skeleton` bars and frames animate with.
 */
export function useSkeletonChain<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const since = useRef(0);

  useLayoutEffect(() => {
    const now = performance.now();
    since.current = chainStart(now);
    const current = chain as NonNullable<typeof chain>;
    current.mounted += 1;
    current.endedAt = null;
    ref.current?.style.setProperty(
      "--skeleton-delay",
      `${Math.round(SKELETON_DELAY_MS - (now - since.current))}ms`,
    );
    return () => {
      current.mounted -= 1;
      if (current.mounted === 0) current.endedAt = performance.now();
    };
  }, []);

  return { ref, since };
}

/** Wraps a loading skeleton so it continues, rather than restarts, the one it replaced. */
export function SkeletonChain({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { ref } = useSkeletonChain<HTMLDivElement>();
  return (
    <div ref={ref} className={cn("easel-skeleton-chain", className)} aria-hidden>
      {children}
    </div>
  );
}

type Phase = "covered" | "revealing" | "done";

/**
 * Renders `children` straight away, underneath a wireframe `skeleton` that sits on top in the
 * same grid cell. When `ready` turns true the skeleton is wiped off top to bottom and the
 * content rises into place from beneath it. If `ready` comes back before the skeleton would
 * have shown, or the user prefers reduced motion, the skeleton is simply dropped.
 *
 * `maxCoverMs` is a safety net: after that long the content is revealed even if `ready`
 * never arrives, so a stuck load degrades to the content's own loading state.
 */
export function RevealOnReady({
  ready,
  skeleton,
  children,
  className,
  maxCoverMs = 8000,
}: {
  ready: boolean;
  skeleton: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  maxCoverMs?: number;
}) {
  const [phase, setPhase] = useState<Phase>(ready ? "done" : "covered");
  const [timedOut, setTimedOut] = useState(false);
  const [wasReady, setWasReady] = useState(ready);
  // Loading again (a new view, say) puts the wireframe back over the content.
  if (wasReady !== ready) {
    setWasReady(ready);
    if (!ready) {
      setPhase("covered");
      setTimedOut(false);
    }
  }
  const settled = ready || timedOut;

  return (
    <div
      className={cn("easel-reveal", className)}
      data-reveal={phase}
      aria-busy={phase === "covered" || undefined}
    >
      <div className="easel-reveal-content">{children}</div>
      {phase === "done" ? null : (
        <RevealCover
          settled={settled}
          phase={phase}
          setPhase={setPhase}
          maxCoverMs={maxCoverMs}
          ready={ready}
          setTimedOut={setTimedOut}
        >
          {skeleton}
        </RevealCover>
      )}
    </div>
  );
}

function RevealCover({
  settled,
  ready,
  phase,
  setPhase,
  maxCoverMs,
  setTimedOut,
  children,
}: {
  settled: boolean;
  ready: boolean;
  phase: Phase;
  setPhase: React.Dispatch<React.SetStateAction<Phase>>;
  maxCoverMs: number;
  setTimedOut: (value: boolean) => void;
  children: React.ReactNode;
}) {
  const { ref, since } = useSkeletonChain<HTMLDivElement>();

  // Layout effect so a covered → done swap never paints a frame of the half-loaded content.
  useLayoutEffect(() => {
    if (!settled) return;
    setPhase((current) => {
      if (current !== "covered") return current;
      const quick = performance.now() - since.current < SKELETON_DELAY_MS;
      return quick || prefersReducedMotion() ? "done" : "revealing";
    });
  }, [settled, setPhase, since]);

  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setTimedOut(true), maxCoverMs);
    return () => clearTimeout(timer);
  }, [ready, maxCoverMs, setTimedOut]);

  useEffect(() => {
    if (phase !== "revealing") return;
    const timer = setTimeout(() => setPhase("done"), REVEAL_MS + 120);
    return () => clearTimeout(timer);
  }, [phase, setPhase]);

  return (
    <div
      ref={ref}
      className="easel-reveal-cover easel-skeleton-chain"
      aria-hidden
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setPhase("done");
      }}
    >
      <div className="easel-reveal-skeleton">{children}</div>
    </div>
  );
}
