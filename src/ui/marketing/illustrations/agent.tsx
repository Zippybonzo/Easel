import { stillPath, strokeFor } from "../../ai/squiggle/geometry";
import { Art, Label, PAPER, SKETCH, Sparkle, ink } from "../sketch";

const AI = "var(--ai)";

/**
 * Easel Agent at work: a page on the left with a paragraph it is writing (washed purple, its
 * caret and name at the end), and the agent's panel on the right with the question, an answer
 * with numbered sources, and the squiggle running purple in its header and along the prompt.
 */
export function AgentIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A page with a paragraph being written in purple by Easel Agent, beside the agent's panel. In the panel, someone asks what changed in the launch plan this week, and the agent answers in a few lines with two numbered sources. Its squiggle runs purple while it works."
    >
      {/* The page */}
      <g filter={SKETCH} {...ink}>
        <rect x="24" y="36" width="330" height="340" rx="8" fill={PAPER} />
        <path d="M54 82h150" strokeWidth="8" />
        <path d="M54 116h250M54 136h226M54 156h180" strokeWidth="3" opacity="0.3" />
        <path d="M54 196h120" strokeWidth="5" opacity="0.8" />
      </g>
      {/* The paragraph it is writing */}
      <rect x="48" y="214" width="272" height="66" rx="4" fill="var(--ai-bg-strong)" />
      <g filter={SKETCH} {...ink}>
        <path d="M54 230h250M54 248h232" strokeWidth="3" opacity="0.55" />
        <path className="mk-type-line" pathLength={1} d="M54 266h150" strokeWidth="3" />
      </g>
      <g className="mk-agent-caret">
        <path d="M210 254v24" stroke={AI} strokeWidth="2.5" strokeLinecap="round" />
        <rect x="210" y="234" width="88" height="18" rx="4" fill="var(--ai-fill)" />
        <path
          d={stillPath({ width: 12, height: 12 })}
          transform="translate(216 237)"
          stroke="#fff"
          strokeWidth={strokeFor({ width: 12, height: 12 })}
          strokeLinecap="round"
          fill="none"
        />
        <Label x={232} y={247} size={10} weight={600} fill="#fff">
          Easel Agent
        </Label>
      </g>
      <g filter={SKETCH} {...ink}>
        <path d="M54 314h236M54 334h190" strokeWidth="3" opacity="0.3" />
      </g>
      {/* The panel */}
      <g filter={SKETCH} {...ink}>
        <rect x="300" y="64" width="236" height="300" rx="10" fill={PAPER} />
        <path d="M300 104h236" strokeWidth="2" opacity="0.35" />
      </g>
      {/* Easel Agent's face */}
      <g
        transform="translate(312 72) scale(0.5)"
        stroke="var(--text-primary)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M17 33.5l-3.5 9M31 33.5l3.5 9M24 34v6.5" />
        <path
          d="M12.2 11.8c7.3-1.5 14.7-1.8 22.1-.9 1.3.2 2.3 1.2 2.5 2.5.8 5.8.7 11.6-.3 17.4-.2 1.3-1.3 2.3-2.6 2.5-6.9 1-13.9 1-20.8 0-1.3-.2-2.3-1.2-2.5-2.5-.9-5.5-.9-11 0-16.5.2-1.3 1.1-2.2 1.6-2.5Z"
          fill={PAPER}
        />
        <path d="M20.2 26.5c2.3 2.1 5.3 2.1 7.6 0" />
        <ellipse cx="19.3" cy="20.7" rx="1.9" ry="2.3" fill="var(--text-primary)" stroke="none" />
        <ellipse cx="28.7" cy="20.7" rx="1.9" ry="2.3" fill="var(--text-primary)" stroke="none" />
      </g>
      <Label x={344} y={90} size={12} weight={600} fill="var(--text-primary)">
        Easel Agent
      </Label>
      {/* The question */}
      <g filter={SKETCH} {...ink}>
        <rect
          x="368"
          y="120"
          width="154"
          height="40"
          rx="10"
          fill="var(--bg-secondary)"
          strokeWidth="2"
        />
      </g>
      <Label x={380} y={137} size={10.5} fill="var(--text-primary)">
        What changed in the
      </Label>
      <Label x={380} y={151} size={10.5} fill="var(--text-primary)">
        launch plan this week?
      </Label>
      {/* The answer, with sources */}
      <g className="mk-answer" filter={SKETCH} {...ink}>
        <path d="M316 184h180M316 202h196M316 220h140" strokeWidth="3" opacity="0.5" />
        <path d="M316 248h170M316 266h120" strokeWidth="3" opacity="0.5" />
      </g>
      <g className="mk-answer">
        <rect x="462" y="212" width="16" height="15" rx="5" fill="var(--bg-hover)" />
        <Label x={470} y={223} size={9.5} anchor="middle">
          1
        </Label>
        <rect x="442" y="258" width="16" height="15" rx="5" fill="var(--ai-bg-strong)" />
        <Label x={450} y={269} size={9.5} anchor="middle" fill="var(--ai-text)">
          2
        </Label>
      </g>
      {/* The prompt, its seam working */}
      <g filter={SKETCH} {...ink}>
        <rect x="314" y="306" width="208" height="42" rx="10" fill={PAPER} strokeWidth="2" />
      </g>
      <Label x={328} y={331} size={11} fill="var(--text-tertiary)">
        Ask a follow-up…
      </Label>
      <circle cx="502" cy="327" r="11" fill="var(--ai-fill)" />
      <path
        d="M502 332v-10M497.5 326.5l4.5-4.5 4.5 4.5"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* While it works, purple travels round the prompt's border. */}
      <defs>
        <linearGradient
          id="mk-agent-orbit"
          x1="314"
          y1="348"
          x2="522"
          y2="306"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" style={{ stopColor: "var(--ai-squiggle-from)" }} />
          <stop offset="1" style={{ stopColor: "var(--ai-squiggle-to)" }} />
        </linearGradient>
      </defs>
      <rect
        className="mk-orbit"
        x="314"
        y="306"
        width="208"
        height="42"
        rx="10"
        pathLength={1}
        stroke="url(#mk-agent-orbit)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <g filter={SKETCH} {...ink}>
        <Sparkle x={540} y={40} r={10} fill="var(--chip-purple)" />
        <circle cx="16" cy="300" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
