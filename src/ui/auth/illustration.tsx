/**
 * Line drawing for the sign-in pages: an easel holding a page, with the things a workspace
 * collects around it. Everything is drawn from theme tokens so it follows light, dark and
 * AMOLED. The turbulence filter nudges the strokes off true so they read as drawn by hand.
 */
export function AuthIllustration({ className }: { className?: string }) {
  const ink = "var(--text-primary)";
  const paper = "var(--bg-primary)";
  const stroke = {
    stroke: ink,
    strokeWidth: 2.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  return (
    <svg viewBox="0 0 520 450" fill="none" className={className} aria-hidden>
      <defs>
        <filter id="auth-sketch" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="7" />
          <feDisplacementMap in="SourceGraphic" scale="4" />
        </filter>
      </defs>

      <g filter="url(#auth-sketch)" {...stroke}>
        <path d="M36 414c96-8 214 8 452-4" />

        {/* Easel legs sit behind the page. */}
        <path d="M260 66l3 342M256 62L156 412M264 62l102 350" />
        <rect x="245" y="52" width="30" height="22" rx="4" fill={paper} />

        <g transform="rotate(-2 260 200)">
          <rect x="160" y="84" width="200" height="224" rx="7" fill={paper} />
          <rect x="144" y="306" width="232" height="13" rx="5" fill={paper} />

          <rect x="180" y="104" width="32" height="32" rx="8" fill="var(--chip-yellow)" />
          <path d="M196 112v16M188 120h16" strokeWidth="2" />
          <path d="M181 158h104" strokeWidth="7" />
          <path d="M181 178h150" strokeWidth="3" opacity="0.3" />

          <rect x="180" y="196" width="16" height="16" rx="4" fill="var(--accent)" />
          <path d="M184 204l3 3 6-7" stroke="#fff" strokeWidth="2" />
          <path d="M208 204h112" strokeWidth="3" opacity="0.3" />
          <rect x="180" y="222" width="16" height="16" rx="4" fill="var(--accent)" />
          <path d="M184 230l3 3 6-7" stroke="#fff" strokeWidth="2" />
          <path d="M208 230h86" strokeWidth="3" opacity="0.3" />
          <rect x="180" y="248" width="16" height="16" rx="4" fill={paper} />
          <path d="M208 256h124" strokeWidth="3" />

          <rect x="180" y="278" width="48" height="16" rx="8" fill="var(--chip-green)" />
          <rect x="234" y="278" width="38" height="16" rx="8" fill="var(--chip-pink)" />
          <rect x="278" y="278" width="54" height="16" rx="8" fill="var(--chip-blue)" />
        </g>

        {/* Plant */}
        <path d="M100 372c-2-30-22-44-40-46 2 24 16 42 40 46Z" fill="var(--chip-green)" />
        <path d="M104 372c0-38 14-58 34-66 4 30-8 54-34 66Z" fill="var(--chip-green)" />
        <path d="M102 372c-6-34-2-58 0-78 14 22 14 52 0 78Z" fill="var(--chip-green)" />
        <path d="M74 372h56l-7 40H81l-7-40Z" fill="var(--chip-orange)" />

        {/* Brush pot */}
        <path d="M418 364l-12-58M430 364l2-70M442 364l16-54" />
        <path d="M402 292l8 16" stroke="var(--color-text-red)" strokeWidth="7" />
        <path d="M432 280v16" stroke="var(--accent)" strokeWidth="7" />
        <path d="M462 296l-5 15" stroke="var(--color-text-yellow)" strokeWidth="7" />
        <path d="M404 362h52l-5 50h-42l-5-50Z" fill={paper} />
        <path d="M407 380h46" />

        {/* Sparkles */}
        <path
          d="M118 70c2 10 5 13 15 15-10 2-13 5-15 15-2-10-5-13-15-15 10-2 13-5 15-15Z"
          fill="var(--chip-yellow)"
        />
        <path d="M462 214c1 6 3 8 9 9-6 1-8 3-9 9-1-6-3-8-9-9 6-1 8-3 9-9Z" fill={paper} />
        <circle cx="64" cy="250" r="4" fill={paper} />
      </g>

      {/* Comment */}
      <g className="auth-float" style={{ animationDelay: "-2s" }}>
        <g filter="url(#auth-sketch)" {...stroke}>
          <path
            d="M58 134h78a12 12 0 0 1 12 12v32a12 12 0 0 1-12 12h-10l6 16-22-16H58a12 12 0 0 1-12-12v-32a12 12 0 0 1 12-12Z"
            fill={paper}
          />
          <circle cx="68" cy="162" r="9" fill="var(--chip-pink)" />
          <path d="M88 156h44M88 169h28" strokeWidth="3" />
        </g>
      </g>

      {/* Sticky note */}
      <g className="auth-float" style={{ animationDelay: "-4s" }}>
        <g filter="url(#auth-sketch)" {...stroke} transform="rotate(7 430 130)">
          <path d="M394 94h72v54l-18 18h-54V94Z" fill="var(--chip-yellow)" />
          <path d="M466 148h-18v18" />
          <path d="M408 114h44M408 128h34M408 142h22" strokeWidth="3" />
        </g>
      </g>

      {/* Someone else's cursor: pink, as purple is kept for AI. */}
      <g className="auth-float">
        <path
          d="M338 226l7 26 6-10 11-3-24-13Z"
          fill="var(--color-text-pink)"
          stroke={paper}
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <rect x="356" y="250" width="44" height="20" rx="4" fill="var(--color-text-pink)" />
        <text
          x="378"
          y="264"
          textAnchor="middle"
          fontSize="11"
          fontWeight="600"
          fill="#fff"
          fontFamily="var(--font-sans)"
        >
          Sam
        </text>
      </g>
    </svg>
  );
}
