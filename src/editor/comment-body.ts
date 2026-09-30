const isRecord = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const INLINE_TYPES = new Set(["text", "mention", "link", "inlineEquation"]);

const isBlock = (node: unknown): node is Record<string, any> =>
  isRecord(node) && typeof node.type === "string" && !INLINE_TYPES.has(node.type);

const linkText = (node: Record<string, any>) =>
  (Array.isArray(node.content) ? node.content : []).map((c: any) => c?.text ?? "").join("");

export function commentBodyToInline(body: unknown): any[] {
  if (!Array.isArray(body)) return [];
  if (!body.some(isBlock)) return body;
  const out: any[] = [];
  const visit = (blocks: unknown[]) => {
    for (const block of blocks) {
      if (!isBlock(block)) {
        out.push(block);
        continue;
      }
      if (out.length) out.push({ type: "text", text: "\n", styles: {} });
      for (const node of Array.isArray(block.content) ? block.content : [])
        out.push(
          isRecord(node) && node.type === "link"
            ? { type: "text", text: linkText(node), styles: {} }
            : node,
        );
      if (Array.isArray(block.children) && block.children.length) visit(block.children);
    }
  };
  visit(body);
  while (out.length && out[out.length - 1]?.text === "\n") out.pop();
  return out;
}

export function inlineToCommentBlocks(body: unknown): any[] {
  const inline = Array.isArray(body) ? body : [];
  if (inline.some(isBlock)) return inline;
  return [
    {
      type: "paragraph",
      content: inline.map((n) =>
        isRecord(n) && n.type !== "text" && n.type !== "link"
          ? { type: "text", text: `@${n.props?.label ?? ""}`, styles: {} }
          : n,
      ),
    },
  ];
}
