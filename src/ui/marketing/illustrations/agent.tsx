import type { CSSProperties } from "react";
import { Art, Label, PAPER, SKETCH, Sparkle, ink } from "../sketch";

const AI = "var(--ai)";

/**
 * Easel Agent's face (the app's `EaselAgentFace`, drawn into this SVG): a little easel with a
 * canvas for a face. Its 48-unit drawing is placed at (x, y) and scaled to `size`. A `live` face
 * glances about while the agent works and blinks when it is done, as the app's does.
 */
function Face({
  x,
  y,
  size,
  color,
  paper,
  weight = 3,
  live = false,
}: {
  x: number;
  y: number;
  size: number;
  color: string;
  paper: string;
  weight?: number;
  live?: boolean;
}) {
  const eyes = (
    <>
      <ellipse cx="19.3" cy="20.7" rx="1.9" ry="2.3" fill={color} stroke="none" />
      <ellipse cx="28.7" cy="20.7" rx="1.9" ry="2.3" fill={color} stroke="none" />
    </>
  );
  return (
    <g
      transform={`translate(${x} ${y}) scale(${size / 48})`}
      stroke={color}
      strokeWidth={weight}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M17 33.5l-3.5 9M31 33.5l3.5 9M24 34v6.5" />
      <path
        d="M12.2 11.8c7.3-1.5 14.7-1.8 22.1-.9 1.3.2 2.3 1.2 2.5 2.5.8 5.8.7 11.6-.3 17.4-.2 1.3-1.3 2.3-2.6 2.5-6.9 1-13.9 1-20.8 0-1.3-.2-2.3-1.2-2.5-2.5-.9-5.5-.9-11 0-16.5.2-1.3 1.1-2.2 1.6-2.5Z"
        fill={paper}
      />
      <path d="M20.2 26.5c2.3 2.1 5.3 2.1 7.6 0" />
      {live ? (
        <g className="mk-agent-look">
          <g className="mk-agent-blink">{eyes}</g>
        </g>
      ) : (
        eyes
      )}
    </g>
  );
}

/**
 * The comet round the prompt, as the app's `PromptOrbit` draws it: layers of one run of purple,
 * longest and faintest first, all ending at the same bright head.
 */
const TRAIL = [
  { length: 0.36, opacity: 0.16, width: 2.5 },
  { length: 0.2, opacity: 0.4, width: 2.5 },
  { length: 0.08, opacity: 1, width: 3 },
] as const;

/**
 * Easel Agent at work, as one ten-second story (marketing.css, "Easel Agent at work"): a
 * question is sent, the answer streams into the panel with two numbered sources, then the agent
 * writes a paragraph into the page, its caret carrying its face. For as long as it works, purple
 * runs round the prompt's border, Send becomes Stop and the agent's eyes glance about. Without
 * motion, that working moment stands still with the paragraph written.
 */
export function AgentIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A page with a paragraph being written in purple by Easel Agent, beside the agent's panel. In the panel, someone asks what changed in the launch plan this week, and the agent answers in a few lines with two numbered sources. Purple runs round the prompt's border while it works."
    >
      {/* The page */}
      <g filter={SKETCH} {...ink}>
        <rect x="24" y="36" width="330" height="340" rx="8" fill={PAPER} />
        <path d="M54 82h150" strokeWidth="8" />
        <path d="M54 116h250M54 136h226M54 156h180" strokeWidth="3" opacity="0.3" />
        <path d="M54 196h120" strokeWidth="5" opacity="0.8" />
      </g>
      {/* The paragraph it writes */}
      <g className="mk-agent-fresh">
        <rect
          className="mk-agent-wash"
          x="46"
          y="216"
          width="274"
          height="62"
          rx="4"
          fill="var(--ai-bg-strong)"
        />
        <g filter={SKETCH} {...ink} strokeWidth="3" opacity="0.55">
          <path className="mk-stream mk-agent-w1" pathLength={1} d="M54 230h226" />
          <path className="mk-stream mk-agent-w2" pathLength={1} d="M54 248h212" />
          <path className="mk-stream mk-agent-w3" pathLength={1} d="M54 266h128" />
        </g>
      </g>
      {/* Its caret, drawn at the paragraph's start and carried along by the animation */}
      <g className="mk-agent-caret">
        <path d="M54 222v16" stroke={AI} strokeWidth="2.5" strokeLinecap="round" />
        <rect x="53" y="204" width="17" height="16" rx="3" fill="var(--ai-fill)" />
        <Face x={55.5} y={206} size={12} color="#fff" paper="none" weight={4} />
      </g>
      <g filter={SKETCH} {...ink}>
        <path d="M54 314h236M54 334h190" strokeWidth="3" opacity="0.3" />
      </g>

      {/* The panel */}
      <g filter={SKETCH} {...ink}>
        <rect x="300" y="64" width="236" height="300" rx="10" fill={PAPER} />
        <path d="M300 104h236" strokeWidth="2" opacity="0.35" />
      </g>
      <Face x={312} y={72} size={24} color="var(--text-primary)" paper={PAPER} live />
      <Label x={344} y={90} size={12} weight={600} fill="var(--text-primary)">
        Easel Agent
      </Label>

      <g className="mk-agent-fresh">
        {/* The question, just sent */}
        <g className="mk-agent-ask">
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
        </g>
        {/* The answer, streaming in, with its sources */}
        <g filter={SKETCH} {...ink} strokeWidth="3" opacity="0.5">
          <path className="mk-stream mk-agent-a1" pathLength={1} d="M316 184h180" />
          <path className="mk-stream mk-agent-a2" pathLength={1} d="M316 202h196" />
          <path className="mk-stream mk-agent-a3" pathLength={1} d="M316 220h140" />
          <path className="mk-stream mk-agent-a4" pathLength={1} d="M316 248h170" />
          <path className="mk-stream mk-agent-a5" pathLength={1} d="M316 266h120" />
        </g>
        <g className="mk-agent-cite mk-agent-cite1">
          <rect x="462" y="212" width="16" height="15" rx="5" fill="var(--bg-hover)" />
          <Label x={470} y={223} size={9.5} anchor="middle">
            1
          </Label>
        </g>
        <g className="mk-agent-cite mk-agent-cite2">
          <rect x="442" y="258" width="16" height="15" rx="5" fill="var(--ai-bg-strong)" />
          <Label x={450} y={269} size={9.5} anchor="middle" fill="var(--ai-text)">
            2
          </Label>
        </g>
      </g>

      {/* The prompt */}
      <g filter={SKETCH} {...ink}>
        <rect x="314" y="306" width="208" height="42" rx="10" fill={PAPER} strokeWidth="2" />
      </g>
      <Label x={328} y={331} size={11} fill="var(--text-tertiary)">
        Ask a follow-up…
      </Label>
      {/* Send while idle; Stop while the agent works, as the app's prompt swaps them. */}
      <g className="mk-agent-send">
        <circle cx="502" cy="327" r="11" fill="var(--ai-fill)" />
        <path
          d="M502 332v-10M497.5 326.5l4.5-4.5 4.5 4.5"
          stroke="#fff"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g className="mk-agent-stop">
        <circle cx="502" cy="327" r="11" fill="var(--text-primary)" />
        <rect x="497.5" y="322.5" width="9" height="9" rx="2" fill={PAPER} />
      </g>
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
      <g className="mk-agent-busy">
        {TRAIL.map((layer, index) => (
          <rect
            key={layer.length}
            className={index === TRAIL.length - 1 ? "mk-orbit mk-orbit-head" : "mk-orbit"}
            x="314"
            y="306"
            width="208"
            height="42"
            rx="10"
            pathLength={1}
            stroke="url(#mk-agent-orbit)"
            strokeWidth={layer.width}
            strokeLinecap="round"
            style={
              {
                "--len": layer.length,
                opacity: layer.opacity,
                strokeDasharray: `${layer.length} ${1 - layer.length}`,
                strokeDashoffset: layer.length,
              } as CSSProperties
            }
          />
        ))}
      </g>
      <g filter={SKETCH} {...ink}>
        <Sparkle x={540} y={40} r={10} fill="var(--chip-purple)" />
        <circle cx="16" cy="300" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
