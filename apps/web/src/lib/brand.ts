/**
 * Easel's logo: Easel Agent's little easel (src/ui/ai/agent-avatar.tsx), an outlined canvas
 * with a face, no background. Kept as plain data so the React mark (src/ui/easel-logo.tsx), the
 * favicon (public/logo.svg, checked against this by a test) and the root error page, which can't
 * rely on the app's components, all draw the same thing.
 */

/** The ink the favicon is drawn in: the app's light-theme text colour. */
export const BRAND_INK = "#37352f";

/**
 * The easel's legs, the canvas and the smile, on Easel Agent's 48 grid. The legs start just
 * below the canvas, where the face starts them behind it, because nothing here fills the canvas
 * to hide their tops.
 */
export const EASEL_LEGS = "M16.35 35.2l-2.85 7.3M31.65 35.2l2.85 7.3M24 35.2v5.3";
export const EASEL_CANVAS =
  "M12.2 11.8c7.3-1.5 14.7-1.8 22.1-.9 1.3.2 2.3 1.2 2.5 2.5.8 5.8.7 11.6-.3 17.4-.2 1.3-1.3 2.3-2.6 2.5-6.9 1-13.9 1-20.8 0-1.3-.2-2.3-1.2-2.5-2.5-.9-5.5-.9-11 0-16.5.2-1.3 1.1-2.2 1.6-2.5Z";
export const EASEL_SMILE = "M20.2 26.5c2.3 2.1 5.3 2.1 7.6 0";
export const EASEL_EYES: readonly (readonly [number, number])[] = [
  [19.3, 20.7],
  [28.7, 20.7],
];

/** Line weight on the 48 grid: heavier when drawn small, as Easel Agent's face does. */
export const easelStroke = (size: number) => (size <= 24 ? 3 : 2.5);

/** Centres the easel (about x 9-38, y 10-43 with its strokes) on the favicon's tile. */
const ON_TILE = "translate(2.2 -0.6) scale(0.92)";

function easelMarkup(ink: string, strokeWidth: number, paper: string) {
  const eyes = EASEL_EYES.map(
    ([cx, cy]) => `<ellipse cx="${cx}" cy="${cy}" rx="1.9" ry="2.3" fill="${ink}"/>`,
  ).join("");
  return (
    `<g stroke="${ink}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" fill="none">` +
    `<path d="${EASEL_LEGS}"/><path d="${EASEL_CANVAS}" fill="${paper}"/><path d="${EASEL_SMILE}"/>` +
    `</g>${eyes}`
  );
}

/**
 * The logo as a standalone SVG document. `tile` puts it on a white rounded square, for the
 * favicon and link previews, which can land on dark backgrounds; otherwise it is the bare
 * outline in `ink`.
 */
export function logoSvg({
  size = 32,
  tile = false,
  ink = BRAND_INK,
}: { size?: number; tile?: boolean; ink?: string } = {}): string {
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${size}" height="${size}" role="img" aria-label="Easel">`;
  if (!tile) return `${head}${easelMarkup(ink, easelStroke(size), "none")}</svg>`;
  return (
    `${head}<rect width="48" height="48" rx="11" fill="#fff"/>` +
    `<g transform="${ON_TILE}">${easelMarkup(ink, 3.4, "#fff")}</g></svg>`
  );
}
