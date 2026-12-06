import { Art, INK, Label, PAPER, SKETCH, Sparkle, ink } from "../sketch";

/**
 * A page built from blocks: a toggle, a callout, a diagram, code, a PDF and the slash menu, whose
 * highlight steps through its items (marketing.css, "Pages").
 */
export function PagesIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 420"
      className={className}
      label="A page made of blocks: a toggle list, a callout, a flow diagram beside a code block and a PDF, with the slash menu open over it."
    >
      <g filter={SKETCH} {...ink}>
        <g transform="rotate(-1 270 210)">
          <rect x="70" y="36" width="400" height="352" rx="8" fill={PAPER} />
          <path d="M100 76h170" strokeWidth="8" />

          <path d="M100 104l6 8 6-8Z" fill={INK} strokeWidth="1.5" />
          <path d="M122 108h150" strokeWidth="3" />
          <path d="M122 128h210M122 144h150" strokeWidth="3" opacity="0.3" />

          <g fill={INK} stroke="none">
            <circle cx="84" cy="176" r="1.8" />
            <circle cx="90" cy="176" r="1.8" />
            <circle cx="84" cy="184" r="1.8" />
            <circle cx="90" cy="184" r="1.8" />
            <circle cx="84" cy="192" r="1.8" />
            <circle cx="90" cy="192" r="1.8" />
          </g>
          <rect x="98" y="164" width="344" height="44" rx="7" fill="var(--color-bg-blue)" />
          <circle cx="118" cy="183" r="8" fill="var(--chip-yellow)" />
          <path d="M115 195h6" strokeWidth="2" />
          <path d="M136 179h180M136 193h120" strokeWidth="3" opacity="0.35" />

          <rect x="128" y="226" width="80" height="26" rx="6" fill="var(--chip-blue)" />
          <rect x="102" y="288" width="64" height="26" rx="6" fill="var(--chip-pink)" />
          <rect x="182" y="288" width="66" height="26" rx="6" fill="var(--chip-green)" />
          <rect x="128" y="340" width="90" height="26" rx="6" fill={PAPER} />
          <g className="mk-draw-group">
            <path className="mk-draw" pathLength={1} d="M158 252c0 14-24 18-24 34" />
            <path className="mk-draw" pathLength={1} d="M178 252c0 14 34 18 37 34" />
            <path className="mk-draw" pathLength={1} d="M134 314c0 12 30 14 34 24" />
            <path className="mk-draw" pathLength={1} d="M215 314c0 12-30 14-34 24" />
          </g>
          <path d="M129 280l5 6 5-6M210 281l5 5 4-6" strokeWidth="2" />

          <rect x="276" y="226" width="166" height="74" rx="6" fill="var(--bg-secondary)" />
          <path d="M292 244h40" stroke="var(--color-text-purple)" strokeWidth="3" />
          <path d="M340 244h56" strokeWidth="3" opacity="0.35" />
          <path d="M304 260h70" stroke="var(--color-text-green)" strokeWidth="3" />
          <path d="M304 276h36" stroke="var(--color-text-orange)" strokeWidth="3" />
          <path d="M348 276h62" strokeWidth="3" opacity="0.35" />

          <rect x="276" y="316" width="166" height="50" rx="6" fill={PAPER} />
          <path d="M290 328h14l6 6v20h-20V328Z" fill="var(--chip-red)" />
          <path d="M320 334h90" strokeWidth="3" />
          <path d="M320 350h56" strokeWidth="3" opacity="0.35" />
        </g>
      </g>

      <g className="mk-float" style={{ animationDelay: "-2s" }}>
        <g filter={SKETCH} {...ink}>
          <rect x="378" y="22" width="164" height="112" rx="10" fill={PAPER} />
        </g>
        {/* The menu's highlight, stepping down its items as if someone pressed ↓ */}
        <rect
          className="mk-slash-pick"
          x="386"
          y="92"
          width="148"
          height="30"
          rx="6"
          fill="var(--accent-bg)"
        />
        <g filter={SKETCH} {...ink}>
          <rect x="394" y="38" width="18" height="18" rx="4" fill="var(--chip-gray)" />
          <path d="M399 44l4 4-4 4" strokeWidth="1.8" />
          <rect x="394" y="68" width="18" height="18" rx="4" fill="var(--chip-yellow)" />
          <rect x="394" y="98" width="18" height="18" rx="4" fill="var(--chip-green)" />
          <path d="M403 101v12" strokeWidth="1.8" />
        </g>
        <Label x={422} y={52} fill="var(--text-primary)">
          Toggle list
        </Label>
        <Label x={422} y={82} fill="var(--text-primary)">
          Callout
        </Label>
        <Label x={422} y={112} fill="var(--text-primary)">
          Columns
        </Label>
      </g>

      <g filter={SKETCH} {...ink}>
        <Sparkle x={40} y={70} r={12} fill="var(--chip-yellow)" />
        <Sparkle x={516} y={300} r={8} />
        <circle cx="34" cy="330" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
