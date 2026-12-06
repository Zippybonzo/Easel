import {
  type ForwardRefExoticComponent,
  Fragment,
  type ReactNode,
  type RefAttributes,
  type SVGProps,
  forwardRef,
  createElement as h,
  useId,
} from "react";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "ref"> & {
  size?: string | number;
  absoluteStrokeWidth?: boolean;
};

export type IconComponent = ForwardRefExoticComponent<IconProps & RefAttributes<SVGSVGElement>>;

export type Weight = "line" | "bold" | "solid";

export type Glyph = {
  d: string | readonly string[];
  /** Units per side of the grid the path is drawn on. Phosphor draws on 256. */
  grid?: number;
  weight?: Weight;
  /** Stroke width the shape is drawn with, in grid units. Lets `strokeWidth` thicken it. */
  line?: number;
  /** The path is a centreline: stroked, unfilled, so a `fill` colour fills its inside. */
  outline?: boolean;
  mirror?: boolean;
  /** Strike the glyph through with a diagonal slash, leaving a gap either side of it. */
  slash?: boolean;
  /** Always centre exactly, e.g. for glyphs that spin. */
  exact?: boolean;
  /** Shift [x, y] in px, applied at the 16px design size, that puts straight edges on pixels. */
  hint?: readonly [number, number];
};

export type PhosphorGlyph = Pick<Glyph, "d" | "hint">;

const WEIGHTS: Record<Weight, Partial<Glyph>> = {
  line: { weight: "line", line: 16 },
  bold: { weight: "bold", line: 24 },
  solid: {},
};

const PHOSPHOR = 256;

/*
 * Phosphor draws on a 16-cell grid, so at 16px every straight edge lands on a whole or half
 * pixel. The UI asks for 14-16px icons almost everywhere; render those at exactly the 16px
 * design scale, offset by whole pixels and nudged by the glyph's hint, instead of shrinking
 * them by a fraction that would smear every edge. Other sizes scale freely, a little larger
 * because Phosphor glyphs sit in more padding than the Lucide ones the call sites were sized
 * for. globals.css then thickens line glyphs to 1.5px on 2x screens, a quarter pixel off the
 * grid, so their stems cover whole device pixels there too.
 */
const designSize = (size: number) => (size >= 14 && size <= 16 ? 16 : size * 1.07);

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

function layout(grid: number, size: number, exact: boolean, hint: Glyph["hint"]) {
  const design = designSize(size);
  const snapped = !exact && design === 16;
  const shift = (size - design) / 2;
  const offset = snapped ? Math.round(shift) : shift;
  const nudge = snapped && hint ? hint : [0, 0];
  const origin = (n: number) => fmt((-(offset + n) * grid) / design);
  const view = fmt((grid * size) / design);
  return {
    viewBox: `${origin(nudge[0]!)} ${origin(nudge[1]!)} ${view} ${view}`,
    design,
    /** Set when the glyph sits on the pixel grid: which axes its hint moved. */
    snap: snapped ? `${nudge[0] ? "x" : ""}${nudge[1] ? "y" : ""}` : undefined,
  };
}

export const frame = (grid: number, size: number, exact = false, hint?: Glyph["hint"]) =>
  layout(grid, size, exact, hint).viewBox;

function Slashed({ grid, line, children }: { grid: number; line: number; children?: ReactNode }) {
  const id = `easel-slash-${useId().replace(/[^\w-]/g, "")}`;
  const a = grid * 0.16;
  const b = grid * 0.84;
  const cut = `M${a} ${a}L${b} ${b}`;
  const box = { x: -grid, y: -grid, width: grid * 3, height: grid * 3 };
  return h(
    Fragment,
    null,
    h(
      "mask",
      { id, maskUnits: "userSpaceOnUse", ...box },
      h("rect", { ...box, fill: "white" }),
      h("path", { d: cut, stroke: "black", strokeWidth: line * 2.6 }),
    ),
    h("g", { mask: `url(#${id})` }, children),
    h("path", { d: cut }),
  );
}

const isLabelled = (props: IconProps) =>
  Boolean(props["aria-label"] || props["aria-labelledby"] || props.role);

export function createIcon(
  name: string,
  source: Glyph,
  weight: Weight = "solid",
  extra?: Partial<Glyph>,
): IconComponent {
  const glyph: Glyph = { ...source, ...WEIGHTS[weight], ...extra };
  const grid = glyph.grid ?? PHOSPHOR;
  const list = typeof glyph.d === "string" ? [glyph.d] : glyph.d;
  const paths = list.map((d) => h("path", { key: d, d }));
  const body = glyph.slash
    ? h(Slashed, { grid, line: glyph.line ?? grid / 16 }, paths)
    : glyph.mirror
      ? // Wrapped twice: the 2x nudge in globals.css transforms the outer group.
        h("g", null, h("g", { transform: `matrix(-1 0 0 1 ${grid} 0)` }, paths))
      : paths;
  const base = glyph.line ?? 0;

  const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon(
    { size = 24, strokeWidth, absoluteStrokeWidth: _absolute, className, children, ...rest },
    ref,
  ) {
    const px = Number(size);
    const fixed = Number.isFinite(px) && px > 0;
    const { viewBox, design, snap } = fixed
      ? layout(grid, px, Boolean(glyph.exact), glyph.hint)
      : { viewBox: `0 0 ${grid} ${grid}`, design: 16, snap: undefined };
    const scale = Number(strokeWidth) / 2;
    const scaled = glyph.line !== undefined && Number.isFinite(scale) && scale > 0;
    const tuned = !scaled && glyph.weight;
    let stroke = 0;
    if (glyph.outline) stroke = scaled ? base * scale : base;
    else if (scaled) stroke = Math.max(0, base * scale - base);
    // Line glyphs are 1px (1.5px on 2x screens, see globals.css) whatever their design size.
    else if (glyph.weight === "line") stroke = Math.max(0, grid / design - base);
    const wide = tuned === "line" && snap === undefined;
    const style = wide
      ? { "--easel-icon-2x": fmt(Math.max(0, (1.5 * grid) / design - base)), ...rest.style }
      : rest.style;
    return h(
      "svg",
      {
        ref,
        xmlns: "http://www.w3.org/2000/svg",
        width: size,
        height: size,
        viewBox,
        overflow: "visible",
        fill: glyph.outline ? "none" : "currentColor",
        ...(stroke
          ? {
              stroke: "currentColor",
              strokeWidth: fmt(stroke),
              strokeLinecap: "round",
              strokeLinejoin: "round",
            }
          : null),
        "data-weight": tuned || undefined,
        "data-snap": tuned ? snap : undefined,
        "aria-hidden": isLabelled(rest) ? undefined : true,
        className: className ? `easel-icon ${className}` : "easel-icon",
        ...rest,
        style,
      },
      body,
      children,
    );
  });
  Icon.displayName = name;
  return Icon;
}
