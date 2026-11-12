import { Art, Cursor, Label, PAPER, SKETCH, Sparkle, Tick, ink } from "../sketch";

const PEOPLE = [
  { x: 398, fill: "var(--chip-pink)", initial: "S" },
  { x: 422, fill: "var(--chip-purple)", initial: "A" },
  { x: 446, fill: "var(--chip-green)", initial: "K" },
];

/** Three people in one page: one selects and comments, one ticks a box, one types. */
export function CollabIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A shared page with three people in it. Ada selects a sentence and leaves a comment, Kit ticks off a checklist item and Sam types a new line."
    >
      <g filter={SKETCH} {...ink}>
        <rect x="50" y="40" width="400" height="352" rx="8" fill={PAPER} />
        <path d="M80 86h160" strokeWidth="8" />
        <path d="M80 120h330M80 156h250" strokeWidth="3" opacity="0.3" />
      </g>

      <rect
        className="mk-select"
        x="156"
        y="128"
        width="176"
        height="20"
        rx="3"
        fill="var(--selection)"
      />

      <g filter={SKETCH} {...ink}>
        <path d="M80 138h300" strokeWidth="3" opacity="0.55" />
        <Tick x={80} y={180} />
        <path d="M106 188h150" strokeWidth="3" opacity="0.3" />
        <Tick x={80} y={206} />
        <path d="M106 214h120" strokeWidth="3" opacity="0.3" />
        <Tick x={80} y={232} filled={false} />
        <g className="mk-collab-tick">
          <Tick x={80} y={232} />
        </g>
        <path d="M106 240h170" strokeWidth="3" />
        <path className="mk-type-line" pathLength={1} d="M80 322h210" strokeWidth="3" />
        <path d="M80 348h290M80 366h200" strokeWidth="3" opacity="0.3" />
      </g>

      <g className="mk-type-caret">
        <path
          d="M84 310v24"
          stroke="var(--color-text-orange)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <rect x="84" y="292" width="34" height="16" rx="4" fill="var(--color-text-orange)" />
        <Label x={101} y={304} size={10} weight={600} fill="#fff" anchor="middle">
          Sam
        </Label>
      </g>

      <g filter={SKETCH} {...ink}>
        {PEOPLE.map((p) => (
          <circle key={p.initial} cx={p.x} cy={40} r={14} fill={p.fill} />
        ))}
      </g>
      {PEOPLE.map((p) => (
        <Label
          key={p.initial}
          x={p.x}
          y={44.5}
          anchor="middle"
          weight={600}
          fill="var(--text-primary)"
        >
          {p.initial}
        </Label>
      ))}

      <g className="mk-comment">
        <g filter={SKETCH} {...ink}>
          <path
            d="M392 104h140a12 12 0 0 1 12 12v40a12 12 0 0 1-12 12H392a12 12 0 0 1-12-12v-12l-14-6 14-6v-16a12 12 0 0 1 12-12Z"
            fill={PAPER}
          />
          <circle cx="402" cy="124" r="9" fill="var(--chip-purple)" />
          <path d="M418 120h60" strokeWidth="3" />
          <path d="M394 146h130M394 158h80" strokeWidth="3" opacity="0.35" />
        </g>
      </g>

      <g className="mk-ada">
        <Cursor x={156} y={134} name="Ada" color="var(--color-text-purple)" />
      </g>
      <g className="mk-kit">
        <Cursor x={90} y={240} name="Kit" color="var(--color-text-green)" />
      </g>

      <g filter={SKETCH} {...ink}>
        <Sparkle x={500} y={300} r={12} fill="var(--chip-yellow)" />
        <Sparkle x={26} y={90} r={8} />
        <circle cx="520" cy="230" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
