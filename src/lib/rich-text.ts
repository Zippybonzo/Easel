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
  if (n.type === "mention") return `@${n.props?.label ?? n.props?.id ?? ""}`;
  if (n.type === "inlineEquation") return String(n.props?.latex ?? "");
  if (n.content) return inlineToPlain(n.content);
  return "";
}

export function plainToInline(text: string): StyledText[] {
  return text ? [{ type: "text", text, styles: {} }] : [];
}

export function inlineToMarkdown(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(inlineToMarkdown).join("");
  const n = content as any;
  if (n.type === "link") return `[${inlineToMarkdown(n.content)}](${n.href})`;
  if (n.type === "inlineEquation") return `$${n.props?.latex ?? ""}$`;
  if (n.type === "mention") return `@${n.props?.label ?? ""}`;
  if (n.type !== "text") return inlineToMarkdown(n.content);
  let t = String(n.text ?? "");
  const s = (n.styles ?? {}) as Record<string, unknown>;
  if (s.code) t = `\`${t}\``;
  if (s.bold) t = `**${t}**`;
  if (s.italic) t = `*${t}*`;
  if (s.strike) t = `~~${t}~~`;
  if (s.underline) t = `<u>${t}</u>`;
  return t;
}
