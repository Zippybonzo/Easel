"use client";

import { cn } from "@/lib/cn";
import { useEffect, useId, useRef, useState } from "react";
import { SWEEP_SECONDS, squigglePath, stillPath, strokeFor, sweepAt } from "./geometry";

/**
 * Easel Agent's squiggle: a grey, hand-drawn loop that is the agent wherever it appears (the
 * launcher, the panel, a comment it wrote, a line under the prompt).
 *
 *   at rest   grey, drifting very slowly so it never looks pasted on
 *   working   purple runs along the line from its start to its tip and grey follows it, again and
 *             again; when the work stops, the sweep in flight finishes before it settles to grey
 *   lit       purple all the way along (an AI entry point, or the agent waiting on you)
 *
 * It fits its frame: a square makes a curl, a strip loops all the way along, and `fill` makes it
 * as wide as whatever it sits in. Every live squiggle shares one animation frame loop, sleeps when
 * scrolled away or the tab is hidden, and holds still for anyone who prefers less motion.
 */

export type SquiggleProps = {
  /** A square frame, in px. */
  size?: number;
  /** A strip: both set its frame. With `fill`, height alone (it takes its container's width). */
  width?: number;
  height?: number;
  /** As wide as its container, re-fitted when that changes. */
  fill?: boolean;
  /** Purple sweeps along the line while true. */
  working?: boolean;
  /** Purple all the way along, without moving. */
  lit?: boolean;
  /** No drift: a fixed drawing (a mark beside a word, a still in a list). */
  still?: boolean;
  /** "grey" uses the squiggle's own grey; "current" follows the text colour. */
  tone?: "grey" | "current";
  className?: string;
  title?: string;
};

// ---------------------------------------------------------------------------------------------
// One frame loop for every live squiggle on the page.

type Tick = (now: number) => void;
const ticks = new Set<Tick>();
let frame = 0;

function loop(now: number) {
  frame = 0;
  if (!ticks.size) return;
  if (!document.hidden) for (const tick of ticks) tick(now);
  frame = requestAnimationFrame(loop);
}

function subscribe(tick: Tick): () => void {
  ticks.add(tick);
  if (!frame) frame = requestAnimationFrame(loop);
  return () => {
    ticks.delete(tick);
    if (!ticks.size && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

let instance = 0;

const reducedMotion = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

// ---------------------------------------------------------------------------------------------

export function Squiggle({
  size = 24,
  width,
  height,
  fill = false,
  working = false,
  lit = false,
  still = false,
  tone = "grey",
  className,
  title,
}: SquiggleProps) {
  const gradient = useId();
  const svg = useRef<SVGSVGElement>(null);
  const rest = useRef<SVGPathElement>(null);
  const glow = useRef<SVGPathElement>(null);
  const h = height ?? size;
  const [measured, setMeasured] = useState<number | null>(null);
  const w = fill ? (measured ?? Math.max(h, width ?? h * 8)) : (width ?? size);
  const frameSize = { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
  const d = stillPath(frameSize);
  const stroke = strokeFor(frameSize);

  // Conform to the container's width.
  useEffect(() => {
    if (!fill) return;
    const el = svg.current?.parentElement;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setMeasured((prev) => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fill]);

  // Motion preference, read after mount so the server's drawing and the first client one match.
  const [reduced, setReduced] = useState(false);
  useEffect(() => setReduced(reducedMotion()), []);

  // A sweep in flight when the work stops runs out to the tip before the loop lets go.
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (working) setSettling(true);
  }, [working]);

  // Live state the frame loop reads without re-rendering.
  const live = useRef({ working, lit, frame: frameSize, still });
  live.current = { working, lit, frame: frameSize, still };

  const animate = !reduced && (!still || working || settling);
  const fw = frameSize.width;
  const fh = frameSize.height;
  useEffect(() => {
    if (!animate) return;
    const el = svg.current;
    const restPath = rest.current;
    const glowPath = glow.current;
    if (!el || !restPath || !glowPath) return;

    const idle = () => {
      const on = live.current.lit;
      glowPath.style.strokeDasharray = on ? "1 0" : "0 2";
      glowPath.style.strokeDashoffset = "0";
      glowPath.style.opacity = on ? "1" : "0";
    };

    instance += 1;
    const phase = (instance * 2.399) % (Math.PI * 2);
    let visible = true;
    let last = 0;
    let time = 0;
    let sweepStart: number | null = null;
    let lastD = "";

    const seen = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
    });
    seen.observe(el);

    const unsubscribe = subscribe((now) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (!visible) return;
      const state = live.current;
      if (!state.still) {
        time += dt;
        const next = squigglePath(state.frame, { time, phase });
        if (next !== lastD) {
          lastD = next;
          restPath.setAttribute("d", next);
          glowPath.setAttribute("d", next);
        }
      }
      // The sweep: start one when work begins; while it lasts, start the next as each ends;
      // once it stops, let the one in flight run out to the tip.
      if (sweepStart === null && state.working) sweepStart = now;
      if (sweepStart === null) return;
      let u = (now - sweepStart) / (SWEEP_SECONDS * 1000);
      if (u >= 1) {
        if (state.working) {
          sweepStart = now;
          u = 0;
        } else {
          sweepStart = null;
          idle();
          setSettling(false);
          return;
        }
      }
      const { from, to } = sweepAt(u);
      const length = to - from;
      glowPath.style.opacity = length > 0.003 ? "1" : "0";
      glowPath.style.strokeDasharray = `${length} 2`;
      glowPath.style.strokeDashoffset = `${-from}`;
    });

    return () => {
      unsubscribe();
      seen.disconnect();
      // Hand the paths back to the still drawing React rendered.
      const still = stillPath(live.current.frame);
      restPath.setAttribute("d", still);
      glowPath.setAttribute("d", still);
      idle();
    };
    // The frame's size and state are read live; these only decide whether the loop runs.
  }, [animate, fw, fh]);

  // Without motion, purple simply shows while it works.
  const glowOn = lit || (reduced && working);

  return (
    <svg
      ref={svg}
      width={fill ? "100%" : frameSize.width}
      height={frameSize.height}
      viewBox={`0 0 ${frameSize.width} ${frameSize.height}`}
      fill="none"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn(
        "squiggle",
        tone === "current" && "squiggle--current",
        working && "squiggle--working",
        className,
      )}
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <linearGradient
          id={gradient}
          x1="0"
          y1={frameSize.height}
          x2={frameSize.width}
          y2="0"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" style={{ stopColor: "var(--ai-squiggle-from)" }} />
          <stop offset="1" style={{ stopColor: "var(--ai-squiggle-to)" }} />
        </linearGradient>
      </defs>
      <path
        ref={rest}
        className="squiggle__rest"
        d={d}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        ref={glow}
        className="squiggle__glow"
        d={d}
        pathLength={1}
        stroke={`url(#${gradient})`}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={
          glowOn
            ? { strokeDasharray: "1 0", strokeDashoffset: 0, opacity: 1 }
            : { strokeDasharray: "0 2", strokeDashoffset: 0, opacity: 0 }
        }
      />
    </svg>
  );
}

/** The working line: a squiggle as wide as its container, sweeping while `working`. */
export function SquiggleLine({
  working,
  height = 10,
  className,
}: {
  working: boolean;
  height?: number;
  className?: string;
}) {
  return (
    <div className={cn("squiggle-line", className)} aria-hidden data-working={working || undefined}>
      <Squiggle fill height={height} working={working} />
    </div>
  );
}
