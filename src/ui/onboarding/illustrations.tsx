import type { OnboardingStep } from "@/lib/onboarding";
import type { ReactNode } from "react";
import {
  Keycap,
  Lines,
  LinkChain,
  Magnifier,
  PAPER,
  Person,
  Plus,
  SKETCH,
  Sheet,
  Smiley,
  Sparkle,
  SparkleCluster,
  Tick,
  ink,
} from "../marketing/sketch";

/**
 * Onboarding drawings, in the hand-drawn style of the landing and sign-in pages and built from
 * the same kit (src/ui/marketing/sketch.tsx). Every one sits next to text that says the same
 * thing, so they are decorative. The `mk-sketch` filter they point at comes from
 * `SketchDefsOnce`, which the checklist and the Home card render.
 */

function Spot({
  viewBox,
  className,
  children,
}: {
  viewBox: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <svg viewBox={viewBox} fill="none" aria-hidden focusable="false" className={className}>
      {children}
    </svg>
  );
}

/** An easel holding a checklist that is being ticked off, with a couple of sparkles. */
export function ChecklistEaselArt({ className }: { className?: string }) {
  return (
    <Spot viewBox="0 0 240 130" className={className}>
      <g filter={SKETCH} {...ink}>
        <path d="M18 122c62-4 140 4 206-2" />
        <path d="M120 18l1 102M116 16L76 122M124 16l40 106" />
        <rect x="112" y="8" width="16" height="12" rx="3" fill={PAPER} />
        <g transform="rotate(-2 120 62)">
          <rect x="70" y="24" width="100" height="80" rx="5" fill={PAPER} />
          <rect x="62" y="102" width="116" height="9" rx="4" fill={PAPER} />
          <path d="M84 40h40" strokeWidth="6" />
          <Tick x={84} y={50} size={14} />
          <Lines x={106} y={57} widths={[44]} />
          <Tick x={84} y={70} size={14} />
          <Lines x={106} y={77} widths={[34]} />
          <Tick x={84} y={90} size={14} filled={false} />
          <path d="M106 97h48" strokeWidth="3" />
        </g>
        <path d="M196 54l-28 30" />
        <path d="M171 81l-6 6" stroke="var(--color-text-red)" strokeWidth="6" />
        <Sparkle x={38} y={36} r={11} fill="var(--chip-yellow)" />
        <Sparkle x={204} y={26} r={7} />
        <circle cx="44" cy="92" r="3.5" fill={PAPER} />
      </g>
    </Spot>
  );
}

/** Stacked pages with a magnifier over them. */
function SearchSpot({ className }: { className?: string }) {
  return (
    <Spot viewBox="0 0 160 96" className={className}>
      <g filter={SKETCH} {...ink}>
        <rect
          x="34"
          y="20"
          width="54"
          height="66"
          rx="5"
          fill="var(--bg-secondary)"
          transform="rotate(-8 61 53)"
        />
        <Sheet x={50} y={12} w={56} h={70} fold={12} />
        <path d="M60 30h26" strokeWidth="5" />
        <Lines x={60} y={44} widths={[34, 24, 30]} gap={10} />
        <Magnifier x={104} y={56} r={17} />
        <Sparkle x={22} y={24} r={8} fill="var(--chip-yellow)" />
        <circle cx="142" cy="22" r="3" fill={PAPER} />
      </g>
    </Spot>
  );
}

/** A "/" key with a little block menu opening beside it. */
function SlashSpot({ className }: { className?: string }) {
  return (
    <Spot viewBox="0 0 160 96" className={className}>
      <g filter={SKETCH} {...ink}>
        <Keycap x={14} y={38} size={44} label="/" />
        <rect x="74" y="12" width="72" height="74" rx="8" fill={PAPER} />
        <rect x="79" y="37" width="62" height="22" rx="5" fill="var(--accent-bg)" stroke="none" />
        <rect x="84" y="20" width="12" height="12" rx="3" fill="var(--chip-gray)" />
        <path d="M102 26h32" strokeWidth="3" opacity="0.35" />
        <rect x="84" y="42" width="12" height="12" rx="3" fill="var(--chip-yellow)" />
        <path d="M102 48h26" strokeWidth="3" />
        <rect x="84" y="64" width="12" height="12" rx="3" fill="var(--chip-green)" />
        <path d="M102 70h30" strokeWidth="3" opacity="0.35" />
        <Sparkle x={30} y={20} r={7} fill="var(--chip-yellow)" />
      </g>
    </Spot>
  );
}

/** A fresh page with a folded corner and a plus. */
function PageSpot({ className }: { className?: string }) {
  return (
    <Spot viewBox="0 0 160 96" className={className}>
      <g filter={SKETCH} {...ink}>
        <g transform="rotate(-3 78 48)">
          <Sheet x={50} y={10} w={58} h={76} fold={16} />
          <path d="M60 30h28" strokeWidth="5" />
          <Lines x={60} y={44} widths={[36, 26]} gap={11} />
        </g>
        <circle cx="110" cy="70" r="14" fill="var(--chip-green)" />
        <Plus x={110} y={70} size={11} />
        <Sparkle x={30} y={28} r={9} fill="var(--chip-yellow)" />
        <circle cx="136" cy="24" r="3" fill={PAPER} />
      </g>
    </Spot>
  );
}

/** A page wearing a smiley as its icon. */
function IconSpot({ className }: { className?: string }) {
  return (
    <Spot viewBox="0 0 160 96" className={className}>
      <g filter={SKETCH} {...ink}>
        <g transform="rotate(2 80 50)">
          <Sheet x={48} y={14} w={64} h={74} fold={14} />
          <path d="M60 58h34" strokeWidth="5" />
          <Lines x={60} y={72} widths={[40]} />
        </g>
        <Smiley x={70} y={34} r={14} />
        <Sparkle x={126} y={30} r={8} fill="var(--chip-yellow)" />
        <Sparkle x={30} y={66} r={6} />
      </g>
    </Spot>
  );
}

/** Two people joined by a link. */
function ShareSpot({ className }: { className?: string }) {
  return (
    <Spot viewBox="0 0 160 96" className={className}>
      <g filter={SKETCH} {...ink}>
        <path d="M50 44c18-22 42-22 60 0" strokeWidth="2.5" strokeDasharray="3 7" />
        <Person x={38} y={56} r={20} fill="var(--chip-purple)" />
        <Person x={122} y={56} r={20} fill="var(--chip-pink)" />
        <circle cx="80" cy="30" r="13" fill={PAPER} />
        <LinkChain x={80} y={30} size={18} />
        <Sparkle x={80} y={78} r={7} fill="var(--chip-yellow)" />
      </g>
    </Spot>
  );
}

const SPOTS: Record<OnboardingStep, (props: { className?: string }) => ReactNode> = {
  search: SearchSpot,
  slash: SlashSpot,
  page: PageSpot,
  icon: IconSpot,
  share: ShareSpot,
};

/** The small drawing at the top of a step's coach mark. */
export function StepSpot({ step, className }: { step: OnboardingStep; className?: string }) {
  const Drawing = SPOTS[step];
  return <Drawing className={className} />;
}

/**
 * Every step done: the finished checklist, with sparkles that drift for as long as the moment
 * lasts (only when motion is welcome; see onboarding.css).
 */
export function AllSetArt({ className }: { className?: string }) {
  return (
    <Spot viewBox="0 0 240 104" className={className}>
      <g filter={SKETCH} {...ink}>
        <g transform="rotate(3 120 52)">
          <rect x="82" y="10" width="76" height="84" rx="5" fill={PAPER} />
          <path d="M94 26h34" strokeWidth="5" />
          <Tick x={94} y={36} size={14} />
          <Lines x={116} y={43} widths={[28]} />
          <Tick x={94} y={56} size={14} />
          <Lines x={116} y={63} widths={[22]} />
          <Tick x={94} y={76} size={14} />
          <Lines x={116} y={83} widths={[30]} />
        </g>
      </g>
      <g className="easel-onboarding-float">
        <g filter={SKETCH} {...ink}>
          <SparkleCluster x={44} y={30} r={12} />
        </g>
      </g>
      <g className="easel-onboarding-float" style={{ animationDelay: "-3s" }}>
        <g filter={SKETCH} {...ink}>
          <Sparkle x={196} y={30} r={10} fill="var(--chip-green)" />
          <Sparkle x={206} y={78} r={6} fill="var(--chip-pink)" />
          <circle cx="46" cy="84" r="3.5" fill="var(--chip-blue)" />
        </g>
      </g>
    </Spot>
  );
}
