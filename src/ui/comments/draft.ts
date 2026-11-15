/** A person (the default) or an agent: Easel Agent ("easel") or a custom agent. */
export type DraftMention = { id: string; label: string; kind?: "user" | "agent" };
export type Draft = { text: string; mentions: DraftMention[] };
export type CommentBody = any[];

export const emptyDraft: Draft = { text: "", mentions: [] };

export function draftToBody(draft: Draft): CommentBody {
  const known = [...new Map(draft.mentions.map((m) => [m.label, m])).values()].sort(
    (a, b) => b.label.length - a.label.length,
  );
  const out: CommentBody = [];
  let buffer = "";
  const flush = () => {
    if (buffer) out.push({ type: "text", text: buffer, styles: {} });
    buffer = "";
  };
  const text = draft.text;
  let i = 0;
  while (i < text.length) {
    if (text[i] === "@" && (i === 0 || /\s/.test(text[i - 1]!))) {
      const hit = known.find((m) => {
        if (!text.startsWith(m.label, i + 1)) return false;
        const after = text[i + 1 + m.label.length];
        return after === undefined || !/[\p{L}\p{N}_]/u.test(after);
      });
      if (hit) {
        flush();
        out.push({
          type: "mention",
          props: { kind: hit.kind ?? "user", id: hit.id, label: hit.label },
        });
        i += 1 + hit.label.length;
        continue;
      }
    }
    buffer += text[i];
    i++;
  }
  flush();
  return out;
}

export function bodyToDraft(body: CommentBody): Draft {
  const mentions: DraftMention[] = [];
  let text = "";
  const walk = (node: any) => {
    if (node == null) return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.type === "text") text += String(node.text ?? "");
    else if (
      node.type === "mention" &&
      (node.props?.kind === "user" || node.props?.kind === "agent")
    ) {
      const label = String(node.props.label ?? node.props.id ?? "");
      mentions.push({
        id: node.props.id,
        label,
        ...(node.props.kind === "agent" ? { kind: "agent" as const } : {}),
      });
      text += `@${label}`;
    } else if (node.type === "mention") text += `@${node.props?.label ?? ""}`;
    else if (node.content) walk(node.content);
  };
  walk(body);
  return { text, mentions };
}

export function activeMentionQuery(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]{0,32})$/.exec(before);
  if (!match) return null;
  return { start: before.length - match[2]!.length - 1, query: match[2]! };
}

export function insertMention(
  draft: Draft,
  start: number,
  caret: number,
  person: DraftMention,
): { draft: Draft; caret: number } {
  const inserted = `@${person.label} `;
  const text = draft.text.slice(0, start) + inserted + draft.text.slice(caret);
  const mentions = draft.mentions.some(
    (m) => m.id === person.id && m.label === person.label && m.kind === person.kind,
  )
    ? draft.mentions
    : [...draft.mentions, person];
  return { draft: { text, mentions }, caret: start + inserted.length };
}

export const isEmptyDraft = (draft: Draft): boolean => !draft.text.trim();

export type ThreadFilter = "open" | "resolved" | "all";

export function filterThreads<T extends { resolved: boolean }>(
  threads: T[][],
  filter: ThreadFilter,
): T[][] {
  return threads.filter((t) =>
    filter === "all" ? true : filter === "resolved" ? t[0]!.resolved : !t[0]!.resolved,
  );
}

export function groupThreads<T extends { threadId: string }>(comments: T[]): T[][] {
  const threads = new Map<string, T[]>();
  for (const c of comments) threads.set(c.threadId, [...(threads.get(c.threadId) ?? []), c]);
  return [...threads.values()];
}
