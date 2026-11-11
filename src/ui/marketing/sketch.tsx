import type { ReactNode } from "react";

export const INK = "var(--text-primary)";
export const PAPER = "var(--bg-primary)";
export const SKETCH = "url(#mk-sketch)";

export const ink = {
  stroke: INK,
  strokeWidth: 2.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/**
 * The hand-drawn wobble every landing illustration shares. Same turbulence as the sign-in
 * drawing, defined once for the page so each SVG can point at it.
 */
export function SketchDefs() {
  return (
    <svg aria-hidden width="0" height="0" className="mk-defs" focusable="false">
      <defs>
        <filter id="mk-sketch" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="7" />
          <feDisplacementMap in="SourceGraphic" scale="4" />
        </filter>
      </defs>
    </svg>
  );
}

export function Art({
  viewBox,
  label,
  className,
  children,
}: {
  viewBox: string;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <svg viewBox={viewBox} fill="none" role="img" aria-label={label} className={className}>
      {children}
    </svg>
  );
}

export function Sparkle({ x, y, r = 12, fill = PAPER }: { x: number; y: number; r?: number; fill?: string }) {
  const k = r * 0.2;
  return (
    <path
      d={`M${x} ${y - r}c${k} ${r - k} ${k * 1.5} ${r - k * 0.5} ${r} ${r}c-${r - k * 0.5} ${k * 1.5}-${r - k} ${k}-${r} ${r}c-${k}-${r - k}-${k * 1.5}-${r - k * 0.5}-${r}-${r}c${r - k * 0.5}-${k * 1.5} ${r - k}-${k} ${r}-${r}Z`}
      fill={fill}
    />
  );
}

export function Cursor({
  x,
  y,
  name,
  color,
}: {
  x: number;
  y: number;
  name: string;
  color: string;
}) {
  const w = 14 + name.length * 7;
  return (
    <g transform={`translate(${x} ${y})`}>
      <path
        d="M0 0l7 26 6-10 11-3L0 0Z"
        fill={color}
        stroke={PAPER}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <rect x="18" y="24" width={w} height="20" rx="10" fill={color} />
      <text
        x={18 + w / 2}
        y="38"
        textAnchor="middle"
        fontSize="11"
        fontWeight="600"
        fill="#fff"
        fontFamily="var(--font-sans)"
      >
        {name}
      </text>
    </g>
  );
}

export function Label({
  x,
  y,
  children,
  size = 12,
  weight = 500,
  fill = "var(--text-secondary)",
  anchor = "start",
}: {
  x: number;
  y: number;
  children: ReactNode;
  size?: number;
  weight?: number;
  fill?: string;
  anchor?: "start" | "middle" | "end";
}) {
  return (
    <text
      x={x}
      y={y}
      fontSize={size}
      fontWeight={weight}
      fill={fill}
      textAnchor={anchor}
      fontFamily="var(--font-sans)"
      stroke="none"
    >
      {children}
    </text>
  );
}

export function Tick({ x, y, size = 16, filled = true }: { x: number; y: number; size?: number; filled?: boolean }) {
  return (
    <>
      <rect
        x={x}
        y={y}
        width={size}
        height={size}
        rx="4"
        fill={filled ? "var(--accent)" : PAPER}
      />
      {filled ? (
        <path
          d={`M${x + 4} ${y + size / 2}l3 3 6-7`}
          stroke="#fff"
          strokeWidth="2"
        />
      ) : null}
    </>
  );
}
