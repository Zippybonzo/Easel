import { Art, Label, PAPER, SKETCH, Sparkle, ink } from "../sketch";

/** Easel's parts sitting in your own cloud, with the licence tag tied on. */
export function SelfHostIllustration({ className }: { className?: string }) {
  return (
    <Art
      viewBox="0 0 560 400"
      className={className}
      label="A cloud holding a Worker, a D1 database and an R2 bucket, with an AGPL-3.0 tag tied to it, a small plant and a heart beside it."
    >
      <g filter={SKETCH} {...ink}>
        <path className="mk-draw" pathLength={1} d="M30 380c150-6 330 6 500-2" />
        <path d="M86 340c-4-30 6-50 24-60 4 26-6 46-24 60Z" fill="var(--chip-green)" />
        <path d="M82 340c-14-20-34-26-48-24 4 18 22 28 48 24Z" fill="var(--chip-green)" />
        <path d="M60 340h48l-6 40H66l-6-40Z" fill="var(--chip-orange)" />
      </g>

      <g className="mk-float">
        <g filter={SKETCH} {...ink}>
          <path d="M318 258c0 26 14 36 26 52" />
          <path
            d="M344 304l70-8a6 6 0 0 1 7 5l4 30a6 6 0 0 1-5 7l-70 8a6 6 0 0 1-7-5l-4-30a6 6 0 0 1 5-7Z"
            fill="var(--chip-yellow)"
          />
          <circle cx="352" cy="318" r="3.5" fill={PAPER} />
          <path
            d="M130 260c-44 0-70-30-62-66 8-34 44-50 76-40 12-46 58-74 110-66 40 6 66 32 76 64 20-18 52-22 76-8 28 16 38 46 30 74 30 8 44 28 38 42H130Z"
            fill={PAPER}
          />
          <rect x="132" y="160" width="50" height="46" rx="10" fill="var(--chip-orange)" />
          <path d="M150 174l-7 9 7 9M164 174l7 9-7 9" strokeWidth="2" />
          <rect x="236" y="160" width="50" height="46" rx="10" fill="var(--chip-blue)" />
          <ellipse cx="261" cy="173" rx="12" ry="4.5" strokeWidth="2" />
          <path
            d="M249 173v18c0 2.5 5.4 4.5 12 4.5s12-2 12-4.5v-18M249 182c0 2.5 5.4 4.5 12 4.5s12-2 12-4.5"
            strokeWidth="2"
          />
          <rect x="340" y="160" width="50" height="46" rx="10" fill="var(--chip-green)" />
          <path d="M353 174h24l-3 20h-18l-3-20ZM351 174h28" strokeWidth="2" />
        </g>
        <g transform="rotate(-6.5 384 322)">
          <Label x={388} y={327} anchor="middle" size={12} weight={600} fill="var(--text-primary)">
            AGPL-3.0
          </Label>
        </g>
        <Label x={157} y={228} anchor="middle" size={12}>
          Worker
        </Label>
        <Label x={261} y={228} anchor="middle" size={12}>
          D1
        </Label>
        <Label x={365} y={228} anchor="middle" size={12}>
          R2
        </Label>
      </g>

      <g filter={SKETCH} {...ink}>
        <path
          d="M478 88c-6-10-22-8-22 4 0 12 22 24 22 24s22-12 22-24c0-12-16-14-22-4Z"
          fill="var(--chip-pink)"
        />
        <Sparkle x={60} y={70} r={13} fill="var(--chip-yellow)" />
        <Sparkle x={500} y={300} r={9} />
        <circle cx="200" cy="320" r="4" fill={PAPER} />
      </g>
    </Art>
  );
}
