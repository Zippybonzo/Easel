import { Fragment } from "react";
import { Art, Label, PAPER, SKETCH, Sparkle, Tick, ink } from "../sketch";

const COLUMNS = [
  { x: 32, name: "To do", chip: "var(--chip-pink)", w: 52, count: "3" },
  { x: 206, name: "Doing", chip: "var(--chip-yellow)", w: 56, count: "2" },
  { x: 380, name: "Done", chip: "var(--chip-green)", w: 50, count: "2" },
];

const CARDS = [
  { col: 0, y: 98, line: 92, tag: "var(--chip-blue)", who: "var(--chip-purple)" },
  { col: 0, y: 170, line: 70, tag: "var(--chip-orange)", who: "var(--chip-green)" },
  { col: 1, y: 98, line: 100, tag: "var(--chip-purple)", who: "var(--chip-pink)" },
  { col: 1, y: 170, line: 64, tag: "var(--chip-blue)", who: "var(--chip-yellow)" },
  { col: 2, y: 98, line: 84, tag: "var(--chip-green)", who: "var(--chip-blue)" },
  { col: 2, y: 170, line: 76, tag: "var(--chip-pink)", who: "var(--chip-purple)" },
];

function Card({
  x,
  y,
  line,
  tag,
  who,
}: {
  x: number;
  y: number;
  line: number;
  tag: string;
  who: string;
}) {
  return (
    <>
      <rect x={x} y={y} width="150" height="60" rx="7" fill={PAPER} />
      <path d={`M${x + 14} ${y + 20}h${line}`} strokeWidth="3" />
      <rect x={x + 14} y={y + 34} width="42" height="14" rx="7" fill={tag} />
      <circle cx={x + 130} cy={y + 41} r="8" fill={who} />
    </>
  );
}

/** A board view where one card is picked up and carried from To do through Doing to Done. */
export function BoardIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A board view with To do, Doing and Done columns. A card is picked up and dragged across to Done, where its checkbox ticks."
    >
      <Label x={40} y={30} weight={600} fill="var(--text-primary)">
        Board
      </Label>
      <Label x={104} y={30}>
        Table
      </Label>
      <Label x={160} y={30}>
        Calendar
      </Label>
      <Label x={234} y={30}>
        Timeline
      </Label>
      <Label x={304} y={30}>
        Chart
      </Label>

      <g filter={SKETCH} {...ink}>
        <path d="M38 42h44" strokeWidth="2.5" />
        <path d="M24 50h512" strokeWidth="1.5" opacity="0.3" />
        {COLUMNS.map((c) => (
          <rect key={c.name} x={c.x} y={66} width={c.w} height={20} rx={10} fill={c.chip} />
        ))}
        {CARDS.map((c) => (
          <Card key={`${c.col}-${c.y}`} x={COLUMNS[c.col]?.x ?? 0} {...c} />
        ))}
      </g>

      {COLUMNS.map((c) => (
        <Fragment key={c.name}>
          <Label x={c.x + c.w / 2} y={80} anchor="middle" fill="var(--text-primary)">
            {c.name}
          </Label>
          <Label x={c.x + c.w + 10} y={80} fill="var(--text-tertiary)">
            {c.count}
          </Label>
          <Label x={c.x + 4} y={330} fill="var(--text-tertiary)">
            + New page
          </Label>
        </Fragment>
      ))}

      <g className="mk-drag">
        <rect
          className="mk-drag-shadow"
          x="36"
          y="250"
          width="150"
          height="60"
          rx="8"
          fill="var(--text-primary)"
        />
        <g filter={SKETCH} {...ink}>
          <Card x={32} y={242} line={74} tag="var(--chip-yellow)" who="var(--chip-pink)" />
          <rect x="146" y="254" width="16" height="16" rx="4" fill={PAPER} />
          <g className="mk-drag-tick">
            <Tick x={146} y={254} />
          </g>
        </g>
        <path
          className="mk-drag-hand"
          d="M120 280l7 26 6-10 11-3-24-13Z"
          fill="var(--text-primary)"
          stroke={PAPER}
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </g>

      <g filter={SKETCH} {...ink}>
        <Sparkle x={530} y={372} r={10} fill="var(--chip-yellow)" />
        <circle cx="20" cy="372" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
