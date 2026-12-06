import { Art, INK, Label, PAPER, SKETCH, Sparkle, ink } from "../sketch";

const ROWS = [
  { y: 138, line: 70, chip: "var(--chip-green)" },
  { y: 168, line: 54, chip: "var(--chip-blue)" },
  { y: 198, line: 80, chip: "var(--chip-green)" },
  { y: 228, line: 62, chip: "var(--chip-pink)" },
];

/**
 * A form whose answers arrive as database rows, with an automation in between. On a loop
 * (marketing.css, "Forms"): an answer is typed, Submit is pressed, the response travels along the
 * arrow and lands as a new row, and the automation fires.
 */
export function FormsIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A form with a text answer, a multiple choice question, a file upload and a submit button. An arrow carries each response into a database table, passing an automation that notifies the team."
    >
      <g filter={SKETCH} {...ink}>
        <rect x="36" y="36" width="214" height="332" rx="10" fill={PAPER} />
        <path
          d="M46 36h194a10 10 0 0 1 10 10v36H36V46a10 10 0 0 1 10-10Z"
          fill="var(--chip-blue)"
        />
        <path d="M58 110h122" strokeWidth="7" />
        <path d="M58 136h80" strokeWidth="3" opacity="0.5" />
        <rect x="58" y="146" width="170" height="28" rx="6" fill={PAPER} />
        {/* The answer being typed. It stays in this group: on its own, one level line has no
            height for the sketch filter's region to cover, and would vanish. */}
        <path className="mk-stream mk-form-type" pathLength={1} d="M70 160h74" strokeWidth="3" />
        <path d="M58 200h100" strokeWidth="3" opacity="0.5" />
        <circle cx="66" cy="222" r="7" fill="var(--accent)" />
        <circle cx="66" cy="222" r="2.5" fill="#fff" stroke="none" />
        <path d="M82 222h64" strokeWidth="3" opacity="0.35" />
        <circle cx="66" cy="246" r="7" fill={PAPER} />
        <path d="M82 246h84" strokeWidth="3" opacity="0.35" />
        <rect x="58" y="266" width="170" height="38" rx="6" fill={PAPER} strokeDasharray="6 7" />
        <path d="M143 294v-16M136 284l7-7 7 7" strokeWidth="2" />
      </g>
      <g className="mk-form-submit">
        <g filter={SKETCH} {...ink}>
          <rect x="58" y="320" width="84" height="30" rx="7" fill="var(--accent)" />
        </g>
        <Label x={100} y={340} anchor="middle" size={13} weight={600} fill="#fff">
          Submit
        </Label>
      </g>

      <g filter={SKETCH} {...ink}>
        <path className="mk-draw" pathLength={1} d="M262 206c26-2 34-42 74-46" />
        <path d="M324 150l14 10-12 12" />
      </g>
      {/* The response on its way: a dot running along the arrow. */}
      <path
        className="mk-form-packet"
        pathLength={1}
        d="M262 206c26-2 34-42 74-46"
        stroke="var(--accent)"
        strokeWidth="8"
        strokeLinecap="round"
      />

      <g className="mk-float" style={{ animationDelay: "-2s" }}>
        <g filter={SKETCH} {...ink}>
          <rect x="240" y="294" width="120" height="26" rx="13" fill={PAPER} />
        </g>
        <g className="mk-form-bolt">
          <g filter={SKETCH} {...ink}>
            <circle cx="300" cy="258" r="22" fill="var(--chip-yellow)" />
            <path d="M303 244l-11 16h9l-3 12 11-17h-9l3-11Z" fill={INK} strokeWidth="1.5" />
          </g>
        </g>
        <Label x={300} y={311.5} anchor="middle" size={12} fill="var(--text-primary)">
          Notify the team
        </Label>
      </g>

      <g filter={SKETCH} {...ink}>
        <rect x="350" y="86" width="186" height="216" rx="10" fill={PAPER} />
        <path d="M350 122h186" strokeWidth="2" />
        <path
          d="M350 152h186M350 182h186M350 212h186M350 242h186M450 122v150"
          strokeWidth="1.5"
          opacity="0.3"
        />
        {ROWS.map((r) => (
          <g key={r.y}>
            <path d={`M366 ${r.y}h${r.line}`} strokeWidth="3" opacity="0.35" />
            <rect x="462" y={r.y - 8} width="52" height="16" rx="8" fill={r.chip} />
          </g>
        ))}
      </g>
      <Label x={366} y={110} size={13} weight={600} fill="var(--text-primary)">
        Responses
      </Label>

      <g className="mk-newrow">
        <rect
          className="mk-newrow-glow"
          x="352"
          y="244"
          width="182"
          height="28"
          fill="var(--color-bg-yellow)"
        />
        <g filter={SKETCH} {...ink}>
          <path d="M366 258h74" strokeWidth="3" />
          <rect x="462" y="250" width="52" height="16" rx="8" fill="var(--chip-yellow)" />
        </g>
      </g>

      <g filter={SKETCH} {...ink}>
        <Sparkle x={510} y={52} r={13} fill="var(--chip-yellow)" />
        <Sparkle x={300} y={92} r={8} />
        <circle cx="520" cy="350" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
