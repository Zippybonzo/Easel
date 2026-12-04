import { Art, Label, Lines, PAPER, Person, SKETCH, Sparkle, ink } from "../sketch";

const FOLDERS = [
  { y: 98, name: "Inbox", count: "4", active: true },
  { y: 124, name: "Starred" },
  { y: 150, name: "Sent" },
  { y: 176, name: "Drafts" },
];

const LABELS = [
  { y: 238, name: "Recruiting", fill: "var(--ai-bg-strong)" },
  { y: 262, name: "Invoices", fill: "var(--chip-green)" },
  { y: 286, name: "Updates", fill: "var(--chip-blue)" },
];

/** The emails already in the inbox, which the new one pushes down. */
const ROWS = [
  {
    y: 136,
    unread: true,
    chip: { name: "Invoices", fill: "var(--chip-green)", w: 58 },
    when: "8:12",
  },
  {
    y: 180,
    unread: true,
    chip: { name: "Updates", fill: "var(--chip-blue)", w: 56 },
    when: "7:30",
  },
  { y: 224, unread: false, chip: null, when: "Yesterday" },
  {
    y: 268,
    unread: false,
    chip: { name: "Updates", fill: "var(--chip-blue)", w: 56 },
    when: "Mon",
  },
];

function Row({
  y,
  unread,
  sender,
  subject,
}: {
  y: number;
  unread: boolean;
  sender: number;
  subject: number;
}) {
  return (
    <>
      <path d={`M170 ${y + 44}h350`} strokeWidth="1.5" opacity="0.2" />
      <path d={`M194 ${y + 22}h${sender}`} strokeWidth="3" opacity={unread ? 1 : 0.45} />
      <path d={`M344 ${y + 22}h${subject}`} strokeWidth="3" opacity="0.3" />
    </>
  );
}

/**
 * Easel Mail, one nine-second story: a new email arrives and pushes the inbox down (6–12%), its
 * unread dot lights, an Auto label files it under Recruiting (24%), and it opens in the reader
 * (42%), where the AI summary writes itself (50–64%). The reader closes and the inbox resets (90%).
 */
export function MailIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A mail inbox with folders and labels down the side. A new email arrives at the top, an AI auto label files it under Recruiting, and it opens in a reader that shows an AI summary above the message."
    >
      <g filter={SKETCH} {...ink}>
        <rect x="24" y="36" width="512" height="340" rx="10" fill={PAPER} />
        <path d="M150 36v340" strokeWidth="2" opacity="0.5" />
        <rect x="34" y="104" width="108" height="22" rx="6" fill="var(--bg-secondary)" />
        <rect x="34" y="52" width="100" height="26" rx="7" fill="var(--accent)" />
      </g>
      <Label x={84} y={69} size={12} weight={600} fill="#fff" anchor="middle">
        New email
      </Label>

      {FOLDERS.map((f) => (
        <g key={f.name}>
          <Label
            x={44}
            y={f.y + 21}
            weight={f.active ? 600 : 500}
            fill={f.active ? "var(--text-primary)" : "var(--text-secondary)"}
          >
            {f.name}
          </Label>
          {f.count ? (
            <Label x={132} y={f.y + 21} size={11} fill="var(--text-tertiary)" anchor="end">
              {f.count}
            </Label>
          ) : null}
        </g>
      ))}
      <Label x={40} y={226} weight={600} fill="var(--text-primary)">
        Labels
      </Label>
      <g filter={SKETCH} {...ink} strokeWidth={2}>
        {LABELS.map((l) => (
          <rect key={l.name} x={44} y={l.y - 2} width={10} height={10} rx={3} fill={l.fill} />
        ))}
      </g>
      {LABELS.map((l) => (
        <Label key={l.name} x={62} y={l.y + 7}>
          {l.name}
        </Label>
      ))}

      <Label x={170} y={68} size={14} weight={650} fill="var(--text-primary)">
        Inbox
      </Label>
      <g filter={SKETCH} {...ink} strokeWidth={2}>
        <rect x="420" y="52" width="100" height="24" rx="12" fill="var(--ai-bg)" />
        <Sparkle x={436} y={64} r={6} fill="var(--ai-bg-strong)" />
        <path d="M170 84h350" strokeWidth="1.5" opacity="0.3" />
      </g>
      <Label x={448} y={68} size={11} weight={600} fill="var(--ai-text)">
        Auto label
      </Label>

      <g className="mk-mail-push">
        {ROWS.map((r, i) => (
          <g key={r.y}>
            <g filter={SKETCH} {...ink}>
              <Row
                y={r.y}
                unread={r.unread}
                sender={[60, 48, 66, 54][i] ?? 56}
                subject={[110, 92, 120, 100][i] ?? 100}
              />
              {r.chip ? (
                <rect
                  x={264}
                  y={r.y + 13}
                  width={r.chip.w}
                  height={18}
                  rx={9}
                  fill={r.chip.fill}
                  strokeWidth={2}
                />
              ) : null}
            </g>
            {r.unread ? <circle cx="182" cy={r.y + 22} r="4" fill="var(--accent)" /> : null}
            {r.chip ? (
              <Label
                x={264 + r.chip.w / 2}
                y={r.y + 26}
                size={10}
                weight={600}
                anchor="middle"
                fill="var(--text-primary)"
              >
                {r.chip.name}
              </Label>
            ) : null}
            <Label x={520} y={r.y + 26} size={11} fill="var(--text-tertiary)" anchor="end">
              {r.when}
            </Label>
          </g>
        ))}
      </g>

      {/* The new email. */}
      <g className="mk-mail-new">
        <rect
          className="mk-mail-glow"
          x="166"
          y="94"
          width="358"
          height="40"
          rx="7"
          fill="var(--color-bg-blue)"
        />
        <g filter={SKETCH} {...ink}>
          <path d="M170 136h350" strokeWidth="1.5" opacity="0.2" />
          <path d="M194 114h56" strokeWidth="3" />
          <path d="M344 114h104" strokeWidth="3" opacity="0.3" />
        </g>
        <circle cx="182" cy="114" r="4" fill="var(--accent)" />
        <Label x={520} y={118} size={11} fill="var(--text-tertiary)" anchor="end">
          9:41
        </Label>
        <g className="mk-mail-label">
          <g filter={SKETCH} {...ink} strokeWidth={2}>
            <rect x="264" y="105" width="70" height="18" rx="9" fill="var(--ai-bg-strong)" />
          </g>
          <Label x={299} y={118} size={10} weight={600} anchor="middle" fill="var(--ai-text)">
            Recruiting
          </Label>
          <g filter={SKETCH} {...ink} strokeWidth={2}>
            <Sparkle x={334} y={102} r={7} fill="var(--chip-yellow)" />
          </g>
        </g>
      </g>

      {/* The reader, sliding over the list. */}
      <g className="mk-mail-reader">
        <g filter={SKETCH} {...ink}>
          <rect x="318" y="92" width="210" height="276" rx="9" fill={PAPER} />
          <path d="M336 120h120" strokeWidth="6" />
          <Person x={348} y={148} r={11} fill="var(--chip-pink)" />
          <path d="M366 144h70" strokeWidth="3" />
          <path d="M366 156h44" strokeWidth="2.5" opacity="0.3" />
          <rect x="334" y="172" width="178" height="80" rx="7" fill="var(--ai-bg)" />
          <Sparkle x={350} y={188} r={7} fill="var(--ai-bg-strong)" />
          <path
            className="mk-mail-sum1"
            pathLength={1}
            d="M346 210h150"
            strokeWidth="3"
            stroke="var(--ai-text)"
            opacity="0.6"
          />
          <path
            className="mk-mail-sum2"
            pathLength={1}
            d="M346 224h130"
            strokeWidth="3"
            stroke="var(--ai-text)"
            opacity="0.6"
          />
          <path
            className="mk-mail-sum3"
            pathLength={1}
            d="M346 238h90"
            strokeWidth="3"
            stroke="var(--ai-text)"
            opacity="0.6"
          />
          <Lines x={336} y={274} widths={[170, 150, 166, 110]} gap={16} />
          <rect x="336" y="336" width="58" height="20" rx="6" fill="var(--bg-secondary)" />
          <rect x="400" y="336" width="62" height="20" rx="6" fill="var(--bg-secondary)" />
        </g>
        <Label x={362} y={192} size={11} weight={600} fill="var(--ai-text)">
          Summary
        </Label>
        <Label x={365} y={350} size={10} weight={500} anchor="middle">
          Reply
        </Label>
        <Label x={431} y={350} size={10} weight={500} anchor="middle">
          Forward
        </Label>
      </g>

      <g filter={SKETCH} {...ink}>
        <Sparkle x={20} y={60} r={10} fill="var(--chip-yellow)" />
        <circle cx="548" cy="320" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
