import { arrowHead, sceneBounds, smoothPath, strokeWidth, textFont, wrapText } from "./geometry";
import {
  type ColorResolver,
  LINE_HEIGHT,
  PALETTES,
  type Shape,
  paletteColors,
  sortShapes,
  stickyTint,
} from "./model";

/**
 * A renderer-neutral description of a shape's SVG. The React canvas turns it into elements
 * and the exporter into a string, so a board looks the same live and exported. Attribute
 * keys are React-style camelCase; `toSvgString` converts them.
 */
export type SvgNode = {
  tag: "path" | "rect" | "ellipse" | "text";
  attrs: Record<string, string | number>;
  lines?: { x: number; y: number; text: string }[];
};

export const STICKY_PAD = 12;
export const TEXT_PAD = 4;

const stroke = (shape: Shape, colors: ColorResolver) => ({
  stroke: colors.ink(shape.color),
  strokeWidth: strokeWidth(shape),
  strokeLinecap: "round",
  strokeLinejoin: "round",
  fill: "none",
});

function textLines(shape: Shape): { x: number; y: number; text: string }[] {
  const font = textFont(shape);
  const pad = shape.type === "sticky" ? STICKY_PAD : TEXT_PAD;
  const lines =
    shape.type === "sticky"
      ? wrapText(shape.text, Math.max(10, shape.w - pad * 2), font)
      : shape.text.split("\n");
  return lines.map((text, i) => ({
    x: shape.x + pad,
    y: shape.y + pad + font * 0.95 + i * font * LINE_HEIGHT,
    text,
  }));
}

export function shapeNodes(shape: Shape, colors: ColorResolver): SvgNode[] {
  switch (shape.type) {
    case "pen":
      return [
        {
          tag: "path",
          attrs: { d: smoothPath(shape.points, shape.x, shape.y), ...stroke(shape, colors) },
        },
      ];
    case "highlighter":
      return [
        {
          tag: "path",
          attrs: {
            d: smoothPath(shape.points, shape.x, shape.y),
            ...stroke(shape, colors),
            strokeOpacity: 0.35,
          },
        },
      ];
    case "line":
    case "arrow": {
      const [ax = 0, ay = 0, bx = 0, by = 0] = shape.points;
      const x1 = shape.x + ax;
      const y1 = shape.y + ay;
      const x2 = shape.x + bx;
      const y2 = shape.y + by;
      const nodes: SvgNode[] = [
        { tag: "path", attrs: { d: `M${x1} ${y1}L${x2} ${y2}`, ...stroke(shape, colors) } },
      ];
      if (shape.type === "arrow")
        nodes.push({
          tag: "path",
          attrs: { d: arrowHead(x1, y1, x2, y2, shape.size), ...stroke(shape, colors) },
        });
      return nodes;
    }
    case "rect":
      return [
        {
          tag: "rect",
          attrs: {
            x: shape.x,
            y: shape.y,
            width: shape.w,
            height: shape.h,
            rx: 4,
            ...stroke(shape, colors),
            fill: shape.fill ? colors.tint(shape.color) : "none",
          },
        },
      ];
    case "ellipse":
      return [
        {
          tag: "ellipse",
          attrs: {
            cx: shape.x + shape.w / 2,
            cy: shape.y + shape.h / 2,
            rx: shape.w / 2,
            ry: shape.h / 2,
            ...stroke(shape, colors),
            fill: shape.fill ? colors.tint(shape.color) : "none",
          },
        },
      ];
    case "text":
      return [
        {
          tag: "text",
          attrs: { fill: colors.ink(shape.color), fontSize: textFont(shape) },
          lines: textLines(shape),
        },
      ];
    case "sticky":
      return [
        {
          tag: "rect",
          attrs: {
            x: shape.x,
            y: shape.y,
            width: shape.w,
            height: shape.h,
            rx: 6,
            fill: colors.tint(stickyTint(shape.color)),
          },
        },
        {
          tag: "text",
          attrs: { fill: colors.ink("default"), fontSize: textFont(shape) },
          lines: textLines(shape),
        },
      ];
  }
}

const escapeXml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export function nodeToSvg(node: SvgNode): string {
  const attrs = Object.entries(node.attrs)
    .map(([key, value]) => ` ${kebab(key)}="${escapeXml(String(value))}"`)
    .join("");
  if (node.tag !== "text") return `<${node.tag}${attrs}/>`;
  const spans = (node.lines ?? [])
    .map((line) => `<tspan x="${line.x}" y="${line.y}">${escapeXml(line.text)}</tspan>`)
    .join("");
  return `<text${attrs} xml:space="preserve">${spans}</text>`;
}

/** A standalone SVG of the whole board, or "" when it is empty. */
export function sceneToSvg(
  shapes: Shape[],
  options: { theme?: "light" | "dark"; padding?: number; title?: string } = {},
): string {
  const bounds = sceneBounds(shapes);
  if (!bounds) return "";
  const pad = options.padding ?? 24;
  const palette = PALETTES[options.theme ?? "light"];
  const colors = paletteColors(palette);
  const x = Math.floor(bounds.x - pad);
  const y = Math.floor(bounds.y - pad);
  const w = Math.ceil(bounds.w + pad * 2);
  const h = Math.ceil(bounds.h + pad * 2);
  const body = sortShapes(shapes)
    .flatMap((shape) => shapeNodes(shape, colors))
    .map(nodeToSvg)
    .join("");
  const title = options.title ? `<title>${escapeXml(options.title)}</title>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" font-family="ui-sans-serif, system-ui, sans-serif" style="max-width:100%;height:auto;background:${palette.bg}" role="img">${title}${body}</svg>`;
}
