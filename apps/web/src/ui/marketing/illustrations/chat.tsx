import { Art, Label, PAPER, Person, SKETCH, Sparkle, ink } from "../sketch";

const CHANNELS = [
  { y: 96, name: "general" },
  { y: 122, name: "design", active: true },
  { y: 148, name: "launch", unread: true },
];

const DMS = [
  { y: 206, name: "Ada", fill: "var(--chip-blue)" },
  { y: 232, name: "Kit", fill: "var(--chip-green)" },
];

/**
 * Easel Chat, one ten-second story: Kit's message arrives (8%), a reaction lands on it (22%),
 * Sam starts typing (30%) and answers with an inline reply (44%), then Easel Agent, brought into
 * the room, posts its answer in purple (62%). The fresh messages clear for the next telling (92%).
 */
export function ChatIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A chat window with channels down the side. In #design, Kit posts a message that gets a reaction, Sam replies to it inline, and Easel Agent joins the conversation with an answer."
    >
      <g filter={SKETCH} {...ink}>
        <rect x="24" y="36" width="512" height="340" rx="10" fill={PAPER} />
        <path d="M156 36v340" strokeWidth="2" opacity="0.5" />
        <rect x="34" y="107" width="114" height="22" rx="6" fill="var(--bg-secondary)" />
      </g>

      <Label x={40} y={66} weight={600} fill="var(--text-primary)">
        Channels
      </Label>
      {CHANNELS.map((c) => (
        <g key={c.name}>
          <Label
            x={44}
            y={c.y}
            weight={c.active || c.unread ? 600 : 500}
            fill={c.active || c.unread ? "var(--text-primary)" : "var(--text-secondary)"}
          >
            {`# ${c.name}`}
          </Label>
          {c.unread ? <circle cx="136" cy={c.y - 4} r="4" fill="var(--accent)" /> : null}
        </g>
      ))}
      <Label x={40} y={182} weight={600} fill="var(--text-primary)">
        Direct messages
      </Label>
      <g filter={SKETCH} {...ink}>
        {DMS.map((d) => (
          <Person key={d.name} x={52} y={d.y - 4} r={9} fill={d.fill} />
        ))}
      </g>
      {DMS.map((d) => (
        <Label key={d.name} x={68} y={d.y}>
          {d.name}
        </Label>
      ))}

      <Label x={176} y={66} size={14} weight={650} fill="var(--text-primary)">
        # design
      </Label>
      <g filter={SKETCH} {...ink}>
        <path d="M156 80h380" strokeWidth="1.5" opacity="0.3" />
        <circle cx="476" cy="60" r="10" fill="var(--chip-pink)" />
        <circle cx="494" cy="60" r="10" fill="var(--chip-blue)" />
        <circle cx="512" cy="60" r="10" fill="var(--chip-green)" />
      </g>

      {/* Earlier in the conversation. */}
      <g filter={SKETCH} {...ink}>
        <Person x={188} y={110} r={12} fill="var(--chip-blue)" />
        <path d="M208 104h40" strokeWidth="3" />
        <path d="M208 122h220M208 136h150" strokeWidth="3" opacity="0.3" />
      </g>

      <g className="mk-chat-kit">
        <g filter={SKETCH} {...ink}>
          <Person x={188} y={170} r={12} fill="var(--chip-green)" />
          <path d="M208 164h30" strokeWidth="3" />
          <path d="M208 182h250M208 196h120" strokeWidth="3" opacity="0.3" />
        </g>
        <g className="mk-chat-react">
          <g filter={SKETCH} {...ink} strokeWidth={2}>
            <rect x="208" y="206" width="48" height="20" rx="10" fill="var(--color-bg-blue)" />
            <Sparkle x={222} y={216} r={6} fill="var(--chip-yellow)" />
          </g>
          <Label x={234} y={220} size={11} weight={600} fill="var(--text-primary)">
            3
          </Label>
        </g>
      </g>

      <g className="mk-chat-sam">
        <g filter={SKETCH} {...ink}>
          <Person x={188} y={252} r={12} fill="var(--chip-orange)" />
          <path d="M208 246h34" strokeWidth="3" />
          <path d="M208 260v16" strokeWidth="2.5" stroke="var(--border-strong)" />
          <path d="M216 268h120" strokeWidth="2.5" opacity="0.25" />
          <path d="M208 288h190" strokeWidth="3" opacity="0.3" />
        </g>
      </g>

      <g className="mk-chat-agent">
        <g filter={SKETCH} {...ink}>
          <rect x="172" y="300" width="300" height="36" rx="8" fill="var(--ai-bg)" />
          <rect x="180" y="306" width="24" height="24" rx="7" fill="var(--ai-bg-strong)" />
          <Sparkle x={192} y={318} r={7} fill={PAPER} />
          <path d="M214 312h72" strokeWidth="3" stroke="var(--ai-text)" />
          <path d="M214 326h220" strokeWidth="3" opacity="0.3" />
        </g>
      </g>

      {/* Sam typing, before the reply lands. */}
      <g className="mk-chat-typing">
        <g filter={SKETCH} {...ink} strokeWidth={2}>
          <rect x="176" y="240" width="52" height="24" rx="12" fill="var(--bg-secondary)" />
        </g>
        <circle className="mk-chat-dot" cx="190" cy="252" r="3.5" fill="var(--text-tertiary)" />
        <circle
          className="mk-chat-dot"
          cx="202"
          cy="252"
          r="3.5"
          fill="var(--text-tertiary)"
          style={{ animationDelay: "-0.9s" }}
        />
        <circle
          className="mk-chat-dot"
          cx="214"
          cy="252"
          r="3.5"
          fill="var(--text-tertiary)"
          style={{ animationDelay: "-0.6s" }}
        />
      </g>

      <g filter={SKETCH} {...ink}>
        <rect x="172" y="344" width="348" height="22" rx="7" fill="var(--bg-secondary)" />
        <rect x="492" y="347" width="24" height="16" rx="5" fill="var(--accent)" />
      </g>
      <Label x={184} y={359} size={11} fill="var(--text-tertiary)">
        Message #design
      </Label>

      <g filter={SKETCH} {...ink}>
        <Sparkle x={540} y={24} r={11} fill="var(--chip-yellow)" />
        <circle cx="14" cy="300" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
