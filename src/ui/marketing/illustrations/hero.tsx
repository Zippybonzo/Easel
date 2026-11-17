import type { CSSProperties } from "react";
import { Art, Cursor, INK, PAPER, SKETCH, Sparkle, Tick, ink } from "../sketch";

const delay = (d: number) => ({ "--d": d }) as CSSProperties;

/** The hero: the sign-in easel's bigger studio, with a database, notes and two people at work. */
export function HeroIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 960 520"
      className={className}
      label="A hand-drawn easel holding a page with a callout, a picture and a checklist. Around it sit a small database table, a sticky note, a comment, a pot of pencils on a stack of books and a plant, while two collaborators' cursors move across the page."
    >
      <g filter={SKETCH} {...ink}>
        <path className="mk-draw" pathLength={1} d="M48 484c180-8 470 8 864-4" />
        <path
          className="mk-draw"
          pathLength={1}
          style={delay(1)}
          d="M480 70l3 406M474 66L372 482M486 66l104 416"
        />
        {/* The easel's clamp arrives with its legs, not before them. */}
        <rect
          className="mk-in"
          style={delay(1)}
          x="464"
          y="54"
          width="32"
          height="24"
          rx="4"
          fill={PAPER}
        />
      </g>

      <g className="mk-in" style={delay(2)}>
        <g filter={SKETCH} {...ink} transform="rotate(-1.5 480 240)">
          <rect x="330" y="90" width="300" height="300" rx="8" fill={PAPER} />
          <rect x="310" y="386" width="340" height="14" rx="5" fill={PAPER} />

          <rect x="354" y="112" width="36" height="36" rx="9" fill="var(--chip-orange)" />
          <circle cx="372" cy="130" r="7" fill="var(--chip-yellow)" />
          <path d="M354 172h150" strokeWidth="8" />
          <path d="M354 196h236M354 212h190" strokeWidth="3" opacity="0.3" />

          <rect x="352" y="230" width="256" height="48" rx="7" fill="var(--color-bg-yellow)" />
          <circle cx="374" cy="254" r="9" fill="var(--chip-yellow)" />
          <path d="M394 248h150M394 262h104" strokeWidth="3" opacity="0.35" />

          <rect x="352" y="294" width="120" height="76" rx="6" fill="var(--chip-blue)" />
          <circle cx="448" cy="312" r="7" fill="var(--chip-yellow)" />
          <path d="M360 362l30-34 22 22 14-12 38 24" strokeWidth="2" />

          <Tick x={490} y={298} />
          <path d="M514 306h80" strokeWidth="3" opacity="0.3" />
          <Tick x={490} y={322} />
          <path d="M514 330h64" strokeWidth="3" opacity="0.3" />
          <Tick x={490} y={346} filled={false} />
          <g className="mk-hero-tick">
            <Tick x={490} y={346} />
          </g>
          <path d="M514 354h72" strokeWidth="3" />
        </g>
      </g>

      <g className="mk-in" style={delay(3)}>
        <g filter={SKETCH} {...ink}>
          <path d="M156 292l14 70M180 280v82M208 296l-20 66" />
          <path d="M154 282l2 10" stroke="var(--color-text-red)" strokeWidth="7" />
          <path d="M180 268v12" stroke="var(--accent)" strokeWidth="7" />
          <path d="M211 286l-3 10" stroke="var(--color-text-yellow)" strokeWidth="7" />
          <rect
            x="104"
            y="398"
            width="156"
            height="26"
            rx="5"
            fill="var(--chip-green)"
            transform="rotate(-3 182 411)"
          />
          <rect x="110" y="424" width="146" height="28" rx="5" fill="var(--chip-pink)" />
          <path d="M128 424v28" />
          <rect x="96" y="452" width="170" height="30" rx="5" fill="var(--chip-blue)" />
          <path d="M240 452v30" />
          <path d="M210 352c18 0 20 30 0 30" />
          <path d="M150 398l4-58h52l4 58Z" fill={PAPER} />
        </g>
      </g>

      <g className="mk-in" style={delay(3)}>
        <g filter={SKETCH} {...ink}>
          <path d="M842 430c-4-44 6-80 30-100 8 40-4 76-30 100Z" fill="var(--chip-green)" />
          <path d="M838 430c-20-30-50-40-70-38 6 28 34 42 70 38Z" fill="var(--chip-green)" />
          <path d="M846 430c18-26 46-34 64-30-8 26-32 36-64 30Z" fill="var(--chip-green)" />
          <path d="M842 426c4-30 12-60 26-84" strokeWidth="1.5" />
          <path d="M806 430h74l-9 52h-56l-9-52Z" fill="var(--chip-orange)" />
        </g>
      </g>

      <g className="mk-in" style={delay(4)}>
        <g className="mk-float" style={{ animationDelay: "-3s" }}>
          <g filter={SKETCH} {...ink} transform="rotate(-4 180 190)">
            <rect x="74" y="118" width="210" height="150" rx="8" fill={PAPER} />
            <path d="M92 135h40" strokeWidth="3" />
            <path d="M200 135h30" strokeWidth="3" opacity="0.5" />
            <path d="M74 150h210" strokeWidth="2" />
            <path
              d="M74 180h210M74 208h210M74 236h210M184 150v118"
              strokeWidth="1.5"
              opacity="0.35"
            />
            <path d="M92 166h66M92 194h52M92 222h72M92 250h44" strokeWidth="3" opacity="0.35" />
            <rect x="200" y="158" width="64" height="16" rx="8" fill="var(--chip-green)" />
            <rect x="200" y="186" width="48" height="16" rx="8" fill="var(--chip-yellow)" />
            <rect x="200" y="214" width="58" height="16" rx="8" fill="var(--chip-pink)" />
            <rect x="200" y="242" width="40" height="16" rx="8" fill="var(--chip-blue)" />
          </g>
        </g>
      </g>

      <g className="mk-in" style={delay(5)}>
        <g className="mk-float" style={{ animationDelay: "-5s" }}>
          <g filter={SKETCH} {...ink} transform="rotate(6 760 150)">
            <path d="M712 104h96v70l-22 22h-74V104Z" fill="var(--chip-yellow)" />
            <path d="M808 174h-22v22" />
            <path d="M728 126h60M728 144h48M728 162h30" strokeWidth="3" />
          </g>
        </g>
      </g>

      <g className="mk-in" style={delay(5)}>
        <g className="mk-float" style={{ animationDelay: "-1s" }}>
          <g filter={SKETCH} {...ink}>
            <path
              d="M676 252h120a12 12 0 0 1 12 12v34a12 12 0 0 1-12 12h-74l-22 16 6-16h-30a12 12 0 0 1-12-12v-34a12 12 0 0 1 12-12Z"
              fill={PAPER}
            />
            <circle cx="684" cy="281" r="10" fill="var(--chip-blue)" />
            <path d="M704 274h86M704 288h52" strokeWidth="3" />
          </g>
        </g>
      </g>

      <g filter={SKETCH} {...ink} className="mk-in" style={delay(6)}>
        <Sparkle x={300} y={66} r={15} fill="var(--chip-yellow)" />
        <Sparkle x={906} y={262} r={9} />
        <Sparkle x={640} y={44} r={8} />
        <circle cx="262" cy="330" r="4" fill={PAPER} />
        <circle cx="712" cy="430" r="4" fill={PAPER} />
        <circle cx="40" cy="300" r="3" fill={INK} />
      </g>

      <g className="mk-in" style={delay(6)}>
        <g className="mk-wander-a">
          <Cursor x={596} y={176} name="Ada" color="var(--color-text-blue)" />
        </g>
        <g className="mk-wander-b">
          <Cursor x={250} y={262} name="Kit" color="var(--color-text-green)" />
        </g>
      </g>
    </Art>
  );
}
