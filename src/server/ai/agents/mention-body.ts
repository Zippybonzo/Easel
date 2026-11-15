import { parseInline } from "@/editor/ai/markdown-blocks";

/**
 * An agent’s Markdown answer as a comment body: paragraphs and line breaks, bold, italic,
 * strikethrough, code and links, which is what a comment can show. Never a mention node, and
 * the “@” is taken off anything that looks like a mention, so an answer can neither ping a
 * person nor start another agent.
 */

export const MAX_REPLY_CHARS = 4000;

/** One line of Markdown reduced to what a comment shows. */
function plainLine(line: string): string {
  return line
    .replace(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/, "**$1**")
    .replace(
      /^(\s*)[-*+]\s+\[( |x|X)\]\s+/,
      (_m, ws: string, c: string) => `${ws}${c === " " ? "☐" : "☑"} `,
    )
    .replace(/^(\s*)[-*+]\s+/, "$1• ")
    .replace(/^\s{0,3}>\s?/, "");
}

export function commentBodyFromMarkdown(markdown: string): any[] {
  let text = markdown
    .replace(/\r\n?/g, "\n")
    // Sources are numbered for the chat; a comment has none to point at.
    .replace(/\s?\[\d{1,2}\](?!\()/g, "")
    // “@Name” becomes “Name”: nothing the agent writes pings anyone.
    .replace(/(^|[\s(["'“‘])@(?=[\p{L}\p{N}_])/gu, "$1")
    .trim();
  if (text.length > MAX_REPLY_CHARS) text = `${text.slice(0, MAX_REPLY_CHARS - 1).trimEnd()}…`;
  const out: any[] = [];
  let inFence = false;
  const lines = text.split("\n");
  lines.forEach((raw, index) => {
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence;
      return;
    }
    const line = inFence ? raw : plainLine(raw);
    if (inFence) out.push({ type: "text", text: line, styles: { code: true } });
    else
      for (const run of parseInline(line)) {
        if (run.type === "text") out.push({ type: "text", text: run.text, styles: run.styles });
        else out.push({ type: "link", href: run.href, content: run.content });
      }
    if (index < lines.length - 1) out.push({ type: "text", text: "\n", styles: {} });
  });
  return out.length ? out : [{ type: "text", text: "", styles: {} }];
}
