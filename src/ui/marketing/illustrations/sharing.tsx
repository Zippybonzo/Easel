import { Fragment } from "react";
import { Art, INK, Label, PAPER, SKETCH, Sparkle, ink } from "../sketch";

const TEAMS = [
  { y: 112, fill: "var(--chip-orange)", name: "Design" },
  { y: 146, fill: "var(--chip-blue)", name: "Engineering" },
  { y: 180, fill: "var(--chip-green)", name: "Operations" },
];

const PEOPLE = [
  { y: 228, fill: "var(--chip-purple)", line: 70, role: "Full access" },
  { y: 262, fill: "var(--chip-pink)", line: 92, role: "Can edit" },
  { y: 296, fill: "var(--chip-yellow)", line: 58, role: "Can view" },
];

/**
 * Teamspaces in a sidebar, a verified wiki page and the share menu with roles and publishing,
 * whose switch flips on once the drawing has arrived (marketing.css, "Sharing").
 */
export function SharingIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A sidebar with Design, Engineering and Operations teamspaces and a private section, a wiki page marked verified, and a share menu giving people full access, edit or view rights with publishing switched on."
    >
      <g className="mk-float" style={{ animationDelay: "-4s" }}>
        <g filter={SKETCH} {...ink} transform="rotate(3 380 130)">
          <rect x="262" y="34" width="236" height="196" rx="8" fill={PAPER} />
          <path d="M286 74h120" strokeWidth="7" />
          <path d="M286 102h180M286 120h150M286 138h170" strokeWidth="3" opacity="0.3" />
          <circle cx="490" cy="42" r="18" fill="var(--chip-blue)" />
          <path d="M482 42l6 6 10-11" strokeWidth="2.5" />
        </g>
      </g>

      <g filter={SKETCH} {...ink}>
        <rect x="30" y="64" width="196" height="232" rx="10" fill="var(--bg-secondary)" />
        {TEAMS.map((t) => (
          <rect key={t.name} x="48" y={t.y - 12} width="22" height="22" rx="6" fill={t.fill} />
        ))}
        <path d="M48 214h176" strokeWidth="1.5" opacity="0.3" />
        <rect x="50" y="238" width="18" height="14" rx="3" fill="var(--chip-gray)" />
        <path d="M53 238v-4a6 6 0 0 1 12 0v4" strokeWidth="2" />
      </g>
      <Label x={48} y={92} size={11} weight={600} fill="var(--text-secondary)">
        Teamspaces
      </Label>
      {TEAMS.map((t) => (
        <Fragment key={t.name}>
          <Label
            x={59}
            y={t.y + 3.5}
            anchor="middle"
            size={11}
            weight={700}
            fill="var(--text-primary)"
          >
            {t.name.slice(0, 1)}
          </Label>
          <Label x={80} y={t.y + 4} size={13} fill="var(--text-primary)">
            {t.name}
          </Label>
        </Fragment>
      ))}
      <Label x={80} y={250} size={13} fill="var(--text-primary)">
        Private
      </Label>

      <g className="mk-float" style={{ animationDelay: "-1s" }}>
        <g filter={SKETCH} {...ink}>
          <rect x="196" y="176" width="330" height="200" rx="12" fill={PAPER} />
          <path d="M196 214h330" strokeWidth="1.5" opacity="0.3" />
          <path d="M214 212h40" strokeWidth="2.5" />
          {PEOPLE.map((p) => (
            <Fragment key={p.role}>
              <circle cx="226" cy={p.y + 10} r="11" fill={p.fill} />
              <path d={`M246 ${p.y + 10}h${p.line}`} strokeWidth="3" />
            </Fragment>
          ))}
          <path d="M196 334h330" strokeWidth="1.5" opacity="0.3" />
          <rect
            className="mk-switch-track"
            x="476"
            y="344"
            width="34"
            height="20"
            rx="10"
            fill="var(--accent)"
          />
        </g>
        <circle className="mk-switch-knob" cx="500" cy="354" r="6.5" fill="#fff" />
        <Label x={214} y={202} size={13} weight={600} fill="var(--text-primary)">
          Share
        </Label>
        <Label x={270} y={202} size={13} fill="var(--text-tertiary)">
          Publish
        </Label>
        {PEOPLE.map((p) => (
          <Fragment key={p.role}>
            <Label x={490} y={p.y + 14} size={12} anchor="end">
              {p.role}
            </Label>
            <path
              d={`M497 ${p.y + 8}l4 4 4-4`}
              stroke={INK}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.5"
            />
          </Fragment>
        ))}
        <Label x={214} y={359} size={13} fill="var(--text-primary)">
          Publish to web
        </Label>
      </g>

      <g filter={SKETCH} {...ink}>
        <Sparkle x={70} y={34} r={13} fill="var(--chip-yellow)" />
        <Sparkle x={540} y={262} r={8} />
        <circle cx="160" cy="340" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
