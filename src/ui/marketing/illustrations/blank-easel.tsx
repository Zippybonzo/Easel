import { Art, PAPER, SKETCH, Sparkle, ink } from "../sketch";

/** A fresh canvas on the easel, with a brush stroke drawing itself. */
export function BlankEaselIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 260 240"
      className={className}
      label="An easel with a fresh canvas and a brush painting its first stroke."
    >
      <g filter={SKETCH} {...ink}>
        <path d="M20 226c80-4 150 4 220-2" />
        <path d="M130 40l2 182M126 38L70 226M134 38l58 188" />
        <rect x="120" y="28" width="20" height="16" rx="3" fill={PAPER} />
        <g transform="rotate(-2 130 112)">
          <rect x="64" y="52" width="132" height="120" rx="6" fill={PAPER} />
          <rect x="54" y="168" width="152" height="10" rx="4" fill={PAPER} />
          <circle cx="170" cy="78" r="10" fill="var(--chip-yellow)" />
          <path
            className="mk-draw mk-draw-slow"
            pathLength={1}
            d="M84 128c12-30 24-30 28-8s14 22 24-4 20-26 26 0"
            stroke="var(--accent)"
            strokeWidth="4"
          />
        </g>
        <path d="M168 120l52-50" />
        <path d="M164 124l6-6" stroke="var(--color-text-red)" strokeWidth="7" />
        <Sparkle x={36} y={52} r={11} fill="var(--chip-yellow)" />
        <Sparkle x={226} y={150} r={7} />
      </g>
    </Art>
  );
}
