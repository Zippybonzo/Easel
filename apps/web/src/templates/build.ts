import { DATABASE_REF_PREFIX, PAGE_REF_PREFIX, type TemplateBlock } from "./types";

type Span =
  | string
  | { text: string; bold?: boolean; italic?: boolean; code?: boolean; href?: string };
type Inline = Span | Span[];

const inline = (input: Inline) => {
  const parts = Array.isArray(input) ? input : [input];
  return parts
    .filter((part) => (typeof part === "string" ? part !== "" : part.text !== ""))
    .map((part) => {
      if (typeof part === "string") return { type: "text", text: part, styles: {} };
      const styles: Record<string, true> = {};
      if (part.bold) styles.bold = true;
      if (part.italic) styles.italic = true;
      if (part.code) styles.code = true;
      const node = { type: "text", text: part.text, styles };
      return part.href ? { type: "link", href: part.href, content: [node] } : node;
    });
};

type BlockColors = { color?: string; background?: string };

const colorProps = ({ color, background }: BlockColors = {}) => ({
  ...(color ? { textColor: color } : {}),
  ...(background ? { backgroundColor: background } : {}),
});

export const p = (text: Inline = "", children?: TemplateBlock[]): TemplateBlock => ({
  type: "paragraph",
  content: inline(text),
  ...(children ? { children } : {}),
});

export const h = (level: 1 | 2 | 3, text: Inline, colors?: BlockColors): TemplateBlock => ({
  type: "heading",
  props: { level, ...colorProps(colors) },
  content: inline(text),
});

export const bullet = (text: Inline, children?: TemplateBlock[]): TemplateBlock => ({
  type: "bulletListItem",
  content: inline(text),
  ...(children ? { children } : {}),
});

export const numbered = (text: Inline): TemplateBlock => ({
  type: "numberedListItem",
  content: inline(text),
});

export const todo = (text: Inline, checked = false): TemplateBlock => ({
  type: "checkListItem",
  props: { checked },
  content: inline(text),
});

export const toggle = (text: Inline, children: TemplateBlock[]): TemplateBlock => ({
  type: "toggleListItem",
  content: inline(text),
  children,
});

export const quote = (text: Inline): TemplateBlock => ({
  type: "quote",
  content: inline(text),
});

export const callout = (
  text: Inline,
  icon: string,
  color = "gray",
  children?: TemplateBlock[],
): TemplateBlock => ({
  type: "callout",
  props: { icon, color },
  content: inline(text),
  ...(children ? { children } : {}),
});

export const divider = (): TemplateBlock => ({ type: "divider" });

export const codeBlock = (text: string, language = "text"): TemplateBlock => ({
  type: "codeBlock",
  props: { language },
  content: inline(text),
});

export const columns = (...cols: TemplateBlock[][]): TemplateBlock => ({
  type: "columnList",
  children: cols.map((children) => ({ type: "column", children })),
});

/** Columns with relative widths, e.g. `weightedColumns([1, 1.5, 1], left, middle, right)`. */
export const weightedColumns = (widths: number[], ...cols: TemplateBlock[][]): TemplateBlock => ({
  type: "columnList",
  children: cols.map((children, i) => ({
    type: "column",
    props: { width: widths[i] ?? 1 },
    children,
  })),
});

export const databaseBlock = (key: string, title: string): TemplateBlock => ({
  type: "childDatabase",
  props: { databaseId: `${DATABASE_REF_PREFIX}${key}`, title },
});

/** A link to one of the template's own sub-pages. */
export const pageLink = (key: string): TemplateBlock => ({
  type: "childPage",
  props: { pageId: `${PAGE_REF_PREFIX}${key}` },
});

/** A link to one of the template's databases, opened as a full page. */
export const databaseLink = (key: string): TemplateBlock => ({
  type: "childPage",
  props: { pageId: `${DATABASE_REF_PREFIX}${key}` },
});

export const image = (caption = ""): TemplateBlock => ({
  type: "image",
  props: { url: "", caption },
});

export const embed = (provider = "", height = 420): TemplateBlock => ({
  type: "embed",
  props: { url: "", provider, height },
});
