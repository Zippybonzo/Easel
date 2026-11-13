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

export function Sparkle({
  x,
  y,
  r = 12,
  fill = PAPER,
}: { x: number; y: number; r?: number; fill?: string }) {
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

export function Tick({
  x,
  y,
  size = 16,
  filled = true,
}: { x: number; y: number; size?: number; filled?: boolean }) {
  return (
    <>
      <rect x={x} y={y} width={size} height={size} rx="4" fill={filled ? "var(--accent)" : PAPER} />
      {filled ? (
        <path d={`M${x + 4} ${y + size / 2}l3 3 6-7`} stroke="#fff" strokeWidth="2" />
      ) : null}
    </>
  );
}

/*
 * Small parts for spot drawings. Like `Sparkle`, each draws with the stroke of the `ink` group
 * around it (`<g filter={SKETCH} {...ink}>`), takes its position and size, and fills only from
 * theme tokens, so it follows light, dark and AMOLED.
 */

/** A sheet of paper with its top-right corner folded over. */
export function Sheet({
  x,
  y,
  w,
  h,
  fold = 14,
  fill = PAPER,
}: { x: number; y: number; w: number; h: number; fold?: number; fill?: string }) {
  const r = 5;
  const right = x + w;
  const bottom = y + h;
  return (
    <>
      <path
        d={`M${x + r} ${y}H${right - fold}L${right} ${y + fold}V${bottom - r}a${r} ${r} 0 0 1-${r} ${r}H${x + r}a${r} ${r} 0 0 1-${r}-${r}V${y + r}a${r} ${r} 0 0 1 ${r}-${r}Z`}
        fill={fill}
      />
      <path d={`M${right - fold} ${y}V${y + fold}H${right}Z`} fill="var(--bg-secondary)" />
    </>
  );
}

/** Lines of text, one per width, `gap` apart; faded like the body text in the other drawings. */
export function Lines({
  x,
  y,
  widths,
  gap = 14,
  weight = 3,
  opacity = 0.3,
}: {
  x: number;
  y: number;
  widths: number[];
  gap?: number;
  weight?: number;
  opacity?: number;
}) {
  return (
    <path
      d={widths.map((w, i) => `M${x} ${y + i * gap}h${w}`).join("")}
      strokeWidth={weight}
      opacity={opacity}
    />
  );
}

/** A keyboard key seen slightly from above, with a short label such as "/" or "⌘K". */
export function Keycap({
  x,
  y,
  size = 40,
  label,
  fill = PAPER,
}: { x: number; y: number; size?: number; label: string; fill?: string }) {
  return (
    <>
      <rect x={x} y={y} width={size} height={size} rx={size * 0.22} fill="var(--bg-secondary)" />
      <rect
        x={x + size * 0.1}
        y={y + size * 0.06}
        width={size * 0.8}
        height={size * 0.7}
        rx={size * 0.16}
        fill={fill}
      />
      <Label
        x={x + size / 2}
        y={y + size * 0.55}
        size={size * 0.4}
        weight={600}
        fill={INK}
        anchor="middle"
      >
        {label}
      </Label>
    </>
  );
}

/** A small round avatar: a tinted disc with a head and shoulders, centred on (x, y). */
export function Person({
  x,
  y,
  r = 14,
  fill = "var(--chip-blue)",
}: { x: number; y: number; r?: number; fill?: string }) {
  return (
    <>
      <circle cx={x} cy={y} r={r} fill={fill} />
      <circle cx={x} cy={y - r * 0.2} r={r * 0.3} fill={PAPER} strokeWidth="2" />
      <path
        d={`M${x - r * 0.55} ${y + r * 0.62}c${r * 0.12}-${r * 0.44} ${r * 0.98}-${r * 0.44} ${r * 1.1} 0`}
        strokeWidth="2"
      />
    </>
  );
}

/** A magnifying glass: the lens centred on (x, y), the handle down and to the right. */
export function Magnifier({
  x,
  y,
  r = 14,
  fill = PAPER,
}: { x: number; y: number; r?: number; fill?: string }) {
  const d = r * 0.72;
  return (
    <>
      <path d={`M${x + d} ${y + d}l${r * 0.8} ${r * 0.8}`} strokeWidth={Math.max(5, r * 0.36)} />
      <circle cx={x} cy={y} r={r} fill={fill} />
      <path
        d={`M${x - r * 0.55} ${y - r * 0.05}a${r * 0.55} ${r * 0.55} 0 0 1 ${r * 0.5}-${r * 0.5}`}
        strokeWidth="2"
        opacity="0.45"
      />
    </>
  );
}

/** A round face, for an emoji badge on a page. */
export function Smiley({
  x,
  y,
  r = 12,
  fill = "var(--chip-yellow)",
}: { x: number; y: number; r?: number; fill?: string }) {
  const eye = Math.max(1.6, r * 0.12);
  return (
    <>
      <circle cx={x} cy={y} r={r} fill={fill} />
      <circle cx={x - r * 0.36} cy={y - r * 0.18} r={eye} fill={INK} stroke="none" />
      <circle cx={x + r * 0.36} cy={y - r * 0.18} r={eye} fill={INK} stroke="none" />
      <path
        d={`M${x - r * 0.46} ${y + r * 0.2}c${r * 0.26} ${r * 0.4} ${r * 0.66} ${r * 0.4} ${r * 0.92} 0`}
        strokeWidth="2"
      />
    </>
  );
}

/** A plus sign centred on (x, y). */
export function Plus({ x, y, size = 12 }: { x: number; y: number; size?: number }) {
  const h = size / 2;
  return <path d={`M${x} ${y - h}v${size}M${x - h} ${y}h${size}`} />;
}

/** Two chain links, the sign for a link, centred on (x, y) and turned 45 degrees. */
export function LinkChain({ x, y, size = 24 }: { x: number; y: number; size?: number }) {
  const w = size * 0.62;
  const h = size * 0.36;
  return (
    <g transform={`rotate(-45 ${x} ${y})`}>
      <rect x={x - w + h * 0.35} y={y - h / 2} width={w} height={h} rx={h / 2} />
      <rect x={x - h * 0.35} y={y - h / 2} width={w} height={h} rx={h / 2} />
    </g>
  );
}

/** A hand-drawn wavy underline starting at (x, y), `w` wide. */
export function Squiggle({
  x,
  y,
  w,
  amp = 3,
  stroke,
}: { x: number; y: number; w: number; amp?: number; stroke?: string }) {
  const waves = Math.max(1, Math.round(w / 16));
  const step = w / waves;
  let d = `M${x} ${y}`;
  for (let i = 0; i < waves; i++) d += `q${step / 4} ${-amp} ${step / 2} 0t${step / 2} 0`;
  return <path d={d} stroke={stroke} />;
}

/** The usual flourish as one piece: a sparkle, a smaller one below right and a dot. */
export function SparkleCluster({
  x,
  y,
  r = 10,
  fill = "var(--chip-yellow)",
}: { x: number; y: number; r?: number; fill?: string }) {
  return (
    <>
      <Sparkle x={x} y={y} r={r} fill={fill} />
      <Sparkle x={x + r * 1.5} y={y + r * 1.4} r={r * 0.55} />
      <circle cx={x - r * 1.1} cy={y + r * 1.3} r={Math.max(2, r * 0.25)} fill={PAPER} />
    </>
  );
}
