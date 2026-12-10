import type { DesktopOS } from "@easel/desktop-bridge/releases";
import type { CSSProperties } from "react";
import { Art, INK, Label, Lines, PAPER, SKETCH, Sparkle, Tick, ink } from "../sketch";

const delay = (d: number) => ({ "--d": d }) as CSSProperties;

/**
 * Easel Desktop on a laptop: a window with tabs, the shared sidebar and a page, a native
 * notification floating off its corner and a download badge bobbing below. The window's
 * controls follow `os`: traffic lights on a Mac, minimise/maximise/close on Windows, round
 * buttons on Linux. All three are drawn and cross-fade (marketing.css `.mk-dl-art`), so
 * switching platform on the page redraws the window in place. `done` swaps the badge for a
 * tick and pops a "ready" card in the window, once the download has started.
 */
export function DesktopIllustration({
  className,
  os,
  done = false,
}: {
  className?: string;
  os: DesktopOS;
  done?: boolean;
}) {
  return (
    <Art
      viewBox="0 0 640 470"
      className={`${className ?? ""} mk-dl-art`}
      label="A hand-drawn laptop running Easel Desktop: a window with two tabs, a sidebar and a page with a checklist, a notification floating beside it and a download badge below."
    >
      <g data-os={os} data-done={done || undefined} className="mk-dl-scene">
        <g filter={SKETCH} {...ink}>
          <path className="mk-draw" pathLength={1} d="M28 448c160-6 420 6 584-2" />
        </g>

        {/* A mug on the left, a plant on the right. */}
        <g className="mk-in" style={delay(3)}>
          <g filter={SKETCH} {...ink}>
            <path d="M34 448l-4-46h46l-4 46H34Z" fill="var(--chip-blue)" />
            <path d="M76 412c16 0 16 22 0 22" />
            <path d="M44 392c-4-8 4-12 0-20M58 392c-4-8 4-12 0-20" strokeWidth="2" opacity="0.5" />
          </g>
        </g>
        <g className="mk-in" style={delay(3)}>
          <g filter={SKETCH} {...ink}>
            <path d="M586 404c-4-34 6-60 26-74 6 30-4 56-26 74Z" fill="var(--chip-green)" />
            <path d="M582 404c-16-22-38-30-54-28 4 20 26 32 54 28Z" fill="var(--chip-green)" />
            <path d="M556 404h56l-7 44h-42l-7-44Z" fill="var(--chip-orange)" />
          </g>
        </g>

        {/* The laptop. */}
        <g className="mk-in" style={delay(1)}>
          <g filter={SKETCH} {...ink}>
            <rect x="104" y="58" width="432" height="318" rx="16" fill="var(--bg-secondary)" />
            <path d="M74 376h492l26 34a8 8 0 0 1-6 12H54a8 8 0 0 1-6-12l26-34Z" fill={PAPER} />
            <path d="M282 396h76" strokeWidth="3" opacity="0.4" />
          </g>
        </g>

        {/* The window. */}
        <g className="mk-in" style={delay(2)}>
          <g filter={SKETCH} {...ink}>
            <rect x="124" y="78" width="392" height="280" rx="10" fill={PAPER} />
            <path d="M124 112h392" strokeWidth="2" />
            {/* The sidebar, under the bar's left cluster, as in the app. */}
            <path d="M206 112v246" strokeWidth="2" />
            <path d="M124 112h82v246h-72a10 10 0 0 1-10-10V112Z" fill="var(--bg-secondary)" />
            <rect x="136" y="126" width="12" height="12" rx="3" fill="var(--chip-orange)" />
            <path d="M156 132h36" strokeWidth="3" opacity="0.5" />
            <Lines x={136} y={156} widths={[50, 40, 56, 34]} gap={18} />
            <rect x="132" y="216" width="66" height="18" rx="5" fill="var(--bg-hover)" />
            <path d="M138 225h44" strokeWidth="3" opacity="0.7" />
            <Lines x={136} y={250} widths={[44, 52]} gap={18} />
          </g>

          {/* Tabs: the open one runs into the page; the open tab moves now and then. */}
          <g filter={SKETCH} {...ink}>
            <g className="mk-dl-tab-a">
              <path d="M210 112v-26h104v26" fill={PAPER} strokeWidth="2" />
            </g>
            <g className="mk-dl-tab-b">
              <path d="M314 112v-26h96v26" fill={PAPER} strokeWidth="2" />
            </g>
            <rect x="220" y="94" width="10" height="10" rx="3" fill="var(--chip-blue)" />
            <path d="M238 99h52" strokeWidth="3" opacity="0.5" />
            <rect x="324" y="94" width="10" height="10" rx="3" fill="var(--chip-pink)" />
            <path d="M342 99h44" strokeWidth="3" opacity="0.5" />
            <path d="M424 92v14M417 99h14" strokeWidth="2" opacity="0.6" />
          </g>

          {/* Window controls, one set per platform; the page shows the one that matches. */}
          <g className="mk-dl-ctl mk-dl-ctl-mac">
            <g filter={SKETCH} {...ink} strokeWidth="2">
              <circle cx="140" cy="95" r="6" fill="var(--color-text-red)" />
              <circle cx="160" cy="95" r="6" fill="var(--color-text-yellow)" />
              <circle cx="180" cy="95" r="6" fill="var(--color-text-green)" />
            </g>
          </g>
          <g className="mk-dl-ctl mk-dl-ctl-windows">
            <g filter={SKETCH} {...ink} strokeWidth="2">
              <path d="M446 96h12" />
              <rect x="470" y="90" width="11" height="11" rx="1" />
              <path d="M494 90l11 11M505 90l-11 11" />
            </g>
          </g>
          <g className="mk-dl-ctl mk-dl-ctl-linux">
            <g filter={SKETCH} {...ink} strokeWidth="2">
              <circle cx="460" cy="95" r="7" fill="var(--bg-secondary)" />
              <path d="M456 96h8" />
              <circle cx="480" cy="95" r="7" fill="var(--bg-secondary)" />
              <rect x="476.5" y="91.5" width="7" height="7" rx="1" strokeWidth="1.5" />
              <circle cx="500" cy="95" r="7" fill="var(--chip-orange)" />
              <path d="M497 92l6 6M503 92l-6 6" strokeWidth="1.5" />
            </g>
          </g>

          {/* The page. */}
          <g filter={SKETCH} {...ink}>
            <rect x="228" y="128" width="28" height="28" rx="7" fill="var(--chip-yellow)" />
            <path d="M228 176h132" strokeWidth="7" />
            <Lines x={228} y={198} widths={[250, 210]} gap={14} />
            <rect x="226" y="226" width="270" height="40" rx="7" fill="var(--color-bg-blue)" />
            <circle cx="246" cy="246" r="8" fill="var(--chip-blue)" />
            <path d="M262 241h140M262 253h96" strokeWidth="3" opacity="0.35" />
            <Tick x={228} y={282} size={14} />
            <path d="M250 289h96" strokeWidth="3" opacity="0.3" />
            <Tick x={228} y={304} size={14} />
            <path d="M250 311h120" strokeWidth="3" opacity="0.3" />
            <Tick x={228} y={326} size={14} filled={false} />
            <g className="mk-dl-tick">
              <Tick x={228} y={326} size={14} />
            </g>
            <path d="M250 333h80" strokeWidth="3" />
          </g>

          {/* "Ready" pops into the window once the download has started. */}
          <g className="mk-dl-ready">
            <g filter={SKETCH} {...ink}>
              <rect x="330" y="292" width="170" height="50" rx="12" fill={PAPER} />
              <circle cx="354" cy="317" r="12" fill="var(--accent)" />
              <path d="M348 317l4 4 8-9" stroke="#fff" strokeWidth="2.5" />
            </g>
            <Label x={374} y={313} size={12} weight={650} fill={INK}>
              You’re all set
            </Label>
            <Label x={374} y={329} size={11}>
              Easel is downloading
            </Label>
          </g>
        </g>

        {/* A native notification, sliding in off the window's corner now and then. */}
        <g className="mk-in" style={delay(4)}>
          <g className="mk-float" style={{ animationDelay: "-2s" }}>
            <g className="mk-dl-notify">
              <g filter={SKETCH} {...ink}>
                <rect x="452" y="18" width="176" height="62" rx="14" fill={PAPER} />
                <rect x="466" y="32" width="34" height="34" rx="9" fill="var(--chip-pink)" />
                <path d="M474 42h18M474 50h12" strokeWidth="2.5" />
                <path d="M510 40h70" strokeWidth="4" />
                <path d="M510 56h100" strokeWidth="3" opacity="0.3" />
              </g>
            </g>
          </g>
        </g>

        {/* The download badge, bobbing; a tick once the download has begun. */}
        <g className="mk-in" style={delay(5)}>
          <g className="mk-dl-badge">
            <g filter={SKETCH} {...ink}>
              <circle cx="104" cy="318" r="34" fill="var(--accent)" />
            </g>
            <g
              className="mk-dl-arrow"
              stroke="#fff"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            >
              <path d="M104 300v32M92 322l12 12 12-12" />
            </g>
            <g
              className="mk-dl-check"
              stroke="#fff"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            >
              <path className="mk-dl-check-path" pathLength={1} d="M90 319l10 10 19-21" />
            </g>
          </g>
        </g>

        <g filter={SKETCH} {...ink}>
          <Sparkle x={56} y={78} r={13} fill="var(--chip-yellow)" />
          <Sparkle x={78} y={110} r={7} />
          <circle cx="600" cy="150" r="4" fill={PAPER} />
          <Sparkle x={588} y={232} r={9} fill="var(--chip-blue)" />
        </g>
      </g>
    </Art>
  );
}
