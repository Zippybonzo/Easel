"use client";

import { usePresence } from "@/lib/motion";
import { useEffect, useId, useRef, useState } from "react";

/**
 * While AI works, a run of purple travels round the prompt's border: a bright head with a tail
 * that fades behind it, going round and round until the work is done, then fading away. It sits
 * over the box it is placed in (which must be `position: relative`), measures that box, and
 * follows its corner radius, so it fits any prompt. It only exists while it is shown.
 */
export function PromptOrbit({ working }: { working: boolean }) {
  const presence = usePresence(working, 260);
  if (!presence.mounted) return null;
  return <Orbit shown={working} />;
}

/** The comet's three layers, longest and faintest first; each ends at the same head. */
const TRAIL = [
  { length: 0.42, className: "ai-prompt-orbit__tail" },
  { length: 0.22, className: "ai-prompt-orbit__body" },
  { length: 0.1, className: "ai-prompt-orbit__head" },
] as const;

function Orbit({ shown }: { shown: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const gradient = useId();
  const [box, setBox] = useState<{ w: number; h: number; r: number } | null>(null);
  // Fade in on the frame after mounting, so the opacity transition has somewhere to start.
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const host = svg.current?.parentElement;
    if (!host) return;
    // Layout size, not the on-screen rect: a panel scaling in mustn't shrink the border.
    const measure = () => {
      const w = host.offsetWidth;
      const h = host.offsetHeight;
      const r = Number.parseFloat(getComputedStyle(host).borderTopLeftRadius) || 0;
      setBox((prev) => (prev && prev.w === w && prev.h === h && prev.r === r ? prev : { w, h, r }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    const frame = requestAnimationFrame(() => setVisible(true));
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  const inset = 0.75;
  return (
    <svg
      ref={svg}
      className="ai-prompt-orbit"
      data-shown={(shown && visible) || undefined}
      width={box?.w ?? 0}
      height={box?.h ?? 0}
      viewBox={box ? `0 0 ${box.w} ${box.h}` : undefined}
      fill="none"
      aria-hidden
    >
      {box ? (
        <>
          <defs>
            <linearGradient
              id={gradient}
              x1="0"
              y1={box.h}
              x2={box.w}
              y2="0"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0" style={{ stopColor: "var(--ai-squiggle-from)" }} />
              <stop offset="1" style={{ stopColor: "var(--ai-squiggle-to)" }} />
            </linearGradient>
          </defs>
          {TRAIL.map((layer) => (
            <rect
              key={layer.className}
              className={layer.className}
              x={inset}
              y={inset}
              width={Math.max(0, box.w - inset * 2)}
              height={Math.max(0, box.h - inset * 2)}
              rx={Math.max(0, box.r - inset)}
              pathLength={1}
              stroke={`url(#${gradient})`}
              style={{ strokeDasharray: `${layer.length} ${1 - layer.length}` }}
            />
          ))}
        </>
      ) : null}
    </svg>
  );
}
