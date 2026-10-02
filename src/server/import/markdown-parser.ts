import { newId } from "@/lib/ids";
import type { BlockJson } from "../durable-objects/yjs-blocks";

type Inline = { type: string; [k: string]: any };

const INLINE_PATTERNS: { re: RegExp; make: (m: RegExpExecArray) => Inline[] }[] = [
  {
    re: /\[([^\]]*)\]\(([^)]+)\)/,
    make: (m) => [{ type: "link", href: m[2]!, content: parseInline(m[1]!) }],
  },
  { re: /`([^`]+)`/, make: (m) => [{ type: "text", text: m[1]!, styles: { code: true } }] },
  {
    re: /\*\*([^*]+)\*\*/,
    make: (m) => parseInline(m[1]!).map((n) => applyStyle(n, "bold")),
  },
  {
    re: /(?<!\*)\*([^*]+)\*(?!\*)/,
    make: (m) => parseInline(m[1]!).map((n) => applyStyle(n, "italic")),
  },
  { re: /~~([^~]+)~~/, make: (m) => parseInline(m[1]!).map((n) => applyStyle(n, "strike")) },
  { re: /\$([^$]+)\$/, make: (m) => [{ type: "inlineEquation", props: { latex: m[1]! } }] },
];

const applyStyle = (node: Inline, style: string): Inline =>
  node.type === "text" ? { ...node, styles: { ...(node.styles ?? {}), [style]: true } } : node;

export function parseInline(text: string): Inline[] {
  if (!text) return [];
  for (const pattern of INLINE_PATTERNS) {
    const m = pattern.re.exec(text);
    if (!m) continue;
    return [
      ...parseInline(text.slice(0, m.index)),
      ...pattern.make(m),
      ...parseInline(text.slice(m.index + m[0].length)),
    ];
  }
  return [{ type: "text", text, styles: {} }];
}

const block = (type: string, props: Record<string, any>, content?: any): BlockJson => ({
  id: newId(),
  type,
  props,
  content,
  children: [],
});

export function markdownToBlocks(markdown: string): BlockJson[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: BlockJson[] = [];
  const stack: { indent: number; block: BlockJson }[] = [];

  const push = (b: BlockJson, indent = 0) => {
    while (stack.length && stack[stack.length - 1]!.indent >= indent) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) parent.block.children.push(b);
    else blocks.push(b);
    stack.push({ indent, block: b });
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const line = raw.trimEnd();
    const indent = raw.length - raw.trimStart().length;
    const trimmed = line.trim();

    if (!trimmed) {
      continue;
    }
    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim() || "text";
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        code.push(lines[i]!);
        i++;
      }
      blocks.push(
        block("codeBlock", { language }, [{ type: "text", text: code.join("\n"), styles: {} }]),
      );
      stack.length = 0;
      continue;
    }
    if (trimmed.startsWith("$$")) {
      const inline = /^\$\$(.+)\$\$$/.exec(trimmed);
      const latex: string[] = [];
      if (inline) latex.push(inline[1]!.trim());
      else {
        if (trimmed.length > 2) latex.push(trimmed.slice(2));
        i++;
        while (i < lines.length && !lines[i]!.trim().endsWith("$$")) {
          latex.push(lines[i]!);
          i++;
        }
        const closing = lines[i]?.trim().replace(/\$\$$/, "");
        if (closing) latex.push(closing);
      }
      blocks.push(block("equation", { latex: latex.join("\n").trim() }));
      stack.length = 0;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      blocks.push(
        block("heading", { level: Math.min(4, heading[1]!.length) }, parseInline(heading[2]!)),
      );
      stack.length = 0;
      continue;
    }
    if (/^(---|\*\*\*|___)$/.test(trimmed)) {
      blocks.push(block("divider", {}));
      stack.length = 0;
      continue;
    }
    const todo = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(trimmed);
    if (todo) {
      push(
        block("checkListItem", { checked: todo[1]!.toLowerCase() === "x" }, parseInline(todo[2]!)),
        indent,
      );
      continue;
    }
    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed);
    if (bullet) {
      push(block("bulletListItem", {}, parseInline(bullet[1]!)), indent);
      continue;
    }
    const numbered = /^(\d+)[.)]\s+(.*)$/.exec(trimmed);
    if (numbered) {
      push(block("numberedListItem", {}, parseInline(numbered[2]!)), indent);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(trimmed);
    if (quote) {
      blocks.push(block("quote", {}, parseInline(quote[1]!)));
      stack.length = 0;
      continue;
    }
    const image = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (image) {
      blocks.push(block("image", { url: image[2]!, caption: image[1]! }));
      stack.length = 0;
      continue;
    }
    if (trimmed.startsWith("|") && lines[i + 1]?.trim().startsWith("|")) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        tableLines.push(lines[i]!.trim());
        i++;
      }
      i--;
      const rows = tableLines
        .filter((l) => !/^\|[\s:|-]+\|$/.test(l))
        .map((l) => ({
          cells: l
            .slice(1, -1)
            .split("|")
            .map((c) => parseInline(c.trim())),
        }));
      blocks.push(block("table", {}, { type: "tableContent", rows }));
      stack.length = 0;
      continue;
    }
    blocks.push(block("paragraph", {}, parseInline(trimmed)));
    stack.length = 0;
  }

  return blocks.length ? blocks : [block("paragraph", {}, [])];
}

export function extractTitle(markdown: string): { title: string; body: string } {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const firstHeading = lines.findIndex((l) => /^#\s+/.test(l.trim()));
  if (firstHeading === -1) return { title: "", body: markdown };
  return {
    title: lines[firstHeading]!.replace(/^#\s+/, "").trim(),
    body: lines.slice(firstHeading + 1).join("\n"),
  };
}
