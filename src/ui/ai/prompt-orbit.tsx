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

/**
 * The comet's layers, longest and faintest first, each ending at the same head: stacked, they
 * read as one line fading out behind it.
 */
const TRAIL = [
  { length: 0.44, opacity: 0.1 },
  { length: 0.32, opacity: 0.18 },
  { length: 0.22, opacity: 0.32 },
  { length: 0.14, opacity: 0.55 },
  { length: 0.07, opacity: 1 },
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
          {TRAIL.map((layer, index) => (
            <rect
              key={layer.length}
              className={index === TRAIL.length - 1 ? "ai-prompt-orbit__head" : undefined}
              x={inset}
              y={inset}
              width={Math.max(0, box.w - inset * 2)}
              height={Math.max(0, box.h - inset * 2)}
              rx={Math.max(0, box.r - inset)}
              pathLength={1}
              stroke={`url(#${gradient})`}
              style={
                {
                  "--orbit-length": layer.length,
                  opacity: layer.opacity,
                  strokeDasharray: `${layer.length} ${1 - layer.length}`,
                } as React.CSSProperties
              }
            />
          ))}
        </>
      ) : null}
    </svg>
  );
}
