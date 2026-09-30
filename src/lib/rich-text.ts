import {
  EASEL_BLOCK_SCHEMA,
  type Styles,
  mentionHref,
  mentionText,
  normaliseInline,
  normaliseStyles,
} from "./block-schema";

export type StyledText = {
  type: "text";
  text: string;
  styles?: Record<string, unknown>;
};
export type InlineNode =
  | StyledText
  | { type: "link"; href: string; content: StyledText[] }
  | { type: string; props?: Record<string, unknown>; content?: any };

export function inlineToPlain(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(inlineToPlain).join("");
  const n = content as any;
  if (n.type === "text") return String(n.text ?? "");
  if (n.type === "link") return inlineToPlain(n.content);
  if (n.type === "mention") return mentionText(n.props);
  if (n.type === "inlineEquation") return String(n.props?.latex ?? "");
  if (n.content) return inlineToPlain(n.content);
  return "";
}

export function plainToInline(text: string): StyledText[] {
  return text ? [{ type: "text", text, styles: {} }] : [];
}

export const textStyles = (styles: unknown): Styles => normaliseStyles(styles, EASEL_BLOCK_SCHEMA);

export const mergeRuns = (content: unknown[]): InlineNode[] =>
  normaliseInline(content, EASEL_BLOCK_SCHEMA);

export function inlineToMarkdown(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return mergeRuns(content).map(inlineToMarkdown).join("");
  const n = content as any;
  if (n.type === "link") return `[${inlineToMarkdown(n.content)}](${n.href})`;
  if (n.type === "inlineEquation") return `$${n.props?.latex ?? ""}$`;
  if (n.type === "mention") {
    const href = mentionHref(n.props);
    return href ? `[${mentionText(n.props)}](${href})` : mentionText(n.props);
  }
  if (n.type !== "text") return inlineToMarkdown(n.content);
  let t = String(n.text ?? "");
  const s = textStyles(n.styles);
  if (s.code) t = `\`${t}\``;
  if (s.bold) t = `**${t}**`;
  if (s.italic) t = `*${t}*`;
  if (s.strike) t = `~~${t}~~`;
  if (s.underline) t = `<u>${t}</u>`;
  return t;
}
