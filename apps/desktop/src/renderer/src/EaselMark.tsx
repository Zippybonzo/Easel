/** Easel's logo, from apps/web/src/lib/brand.ts: an outlined easel with a face. */
export const EASEL_LEGS = "M16.35 35.2l-2.85 7.3M31.65 35.2l2.85 7.3M24 35.2v5.3";
export const EASEL_CANVAS =
  "M12.2 11.8c7.3-1.5 14.7-1.8 22.1-.9 1.3.2 2.3 1.2 2.5 2.5.8 5.8.7 11.6-.3 17.4-.2 1.3-1.3 2.3-2.6 2.5-6.9 1-13.9 1-20.8 0-1.3-.2-2.3-1.2-2.5-2.5-.9-5.5-.9-11 0-16.5.2-1.3 1.1-2.2 1.6-2.5Z";
export const EASEL_SMILE = "M20.2 26.5c2.3 2.1 5.3 2.1 7.6 0";
const EYES = [
  [19.3, 20.7],
  [28.7, 20.7],
] as const;

export function EaselMark({
  size = 32,
  className,
  stroke,
}: {
  size?: number;
  className?: string;
  stroke?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden
      className={className}
    >
      <g
        stroke="currentColor"
        strokeWidth={stroke ?? (size <= 24 ? 3 : 2.5)}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={EASEL_LEGS} />
        <path d={EASEL_CANVAS} />
        <path d={EASEL_SMILE} />
      </g>
      <g fill="currentColor">
        {EYES.map(([cx, cy]) => (
          <ellipse key={cx} cx={cx} cy={cy} rx={1.9} ry={2.3} />
        ))}
      </g>
    </svg>
  );
}
