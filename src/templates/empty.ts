type LooseBlock = {
  type?: string;
  content?: unknown;
  children?: unknown;
};

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((node) => {
      if (!node || typeof node !== "object") return "";
      const n = node as { text?: unknown; content?: unknown; type?: string };
      if (typeof n.text === "string") return n.text;
      if (n.type && n.type !== "text" && n.type !== "link") return "\u0000";
      return textOf(n.content);
    })
    .join("");
};

export function isEmptyDocument(blocks: unknown): boolean {
  if (!Array.isArray(blocks)) return true;
  return blocks.every((raw) => {
    const block = (raw ?? {}) as LooseBlock;
    if (block.type !== "paragraph") return false;
    if (Array.isArray(block.children) && block.children.length) return false;
    return textOf(block.content).trim() === "";
  });
}
