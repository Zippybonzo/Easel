import { DATABASE_REF_PREFIX, type TemplateBlock } from "./types";

type Span = string | { text: string; bold?: boolean; italic?: boolean; code?: boolean };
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
      return { type: "text", text: part.text, styles };
    });
};

export const p = (text: Inline = "", children?: TemplateBlock[]): TemplateBlock => ({
  type: "paragraph",
  content: inline(text),
  ...(children ? { children } : {}),
});

export const h = (level: 1 | 2 | 3, text: string): TemplateBlock => ({
  type: "heading",
  props: { level },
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

export const callout = (text: Inline, icon: string, color = "gray"): TemplateBlock => ({
  type: "callout",
  props: { icon, color },
  content: inline(text),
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

export const databaseBlock = (key: string, title: string): TemplateBlock => ({
  type: "childDatabase",
  props: { databaseId: `${DATABASE_REF_PREFIX}${key}`, title },
});
