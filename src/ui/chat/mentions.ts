import { MENTION_TOKEN } from "@/lib/chat/format";

/**
 * What the composer shows is plain text ("@Ada Lovelace"); what is sent is a token
 * (`<@userId>`). Picking a suggestion remembers the pair, and sending swaps every remembered
 * label still in the text for its token, longest first so "@Ada Lovelace" wins over "@Ada".
 */
export type MentionPair = { label: string; token: string };

export function toTokens(text: string, pairs: MentionPair[]): string {
  let out = text;
  const sorted = [...new Map(pairs.map((p) => [p.label, p])).values()].sort(
    (a, b) => b.label.length - a.label.length,
  );
  for (const { label, token } of sorted) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`${escaped}(?![\\p{L}\\p{N}_-])`, "gu"), token);
  }
  return out;
}

/** The other way, for editing a sent message: tokens back to labels, with the pairs to undo it. */
export function toDisplay(
  body: string,
  names: {
    person: (id: string) => string | undefined;
    agent: (id: string) => string | undefined;
    room: (id: string) => string | undefined;
  },
): { text: string; pairs: MentionPair[] } {
  const pairs: MentionPair[] = [];
  const text = body.replace(MENTION_TOKEN, (token, kind: string, id: string) => {
    const label =
      kind === "@"
        ? `@${names.person(id) ?? "someone"}`
        : kind === "@agent:"
          ? `@${names.agent(id) ?? "agent"}`
          : `#${names.room(id) ?? "channel"}`;
    pairs.push({ label, token });
    return label;
  });
  return { text, pairs };
}

/** The `@que` or `#que` being typed right before the caret, if any. */
export function activeTrigger(
  text: string,
  caret: number,
): { kind: "@" | "#"; query: string; start: number } | null {
  const before = text.slice(0, caret);
  const match = /(^|[\s(])([@#])([^\s@#]{0,30}(?: [^\s@#]{0,20})?)$/u.exec(before);
  if (!match) return null;
  const query = match[3] ?? "";
  // A second word only counts while it still looks like a name being typed.
  if (query.includes(" ") && !/^\S+ \S*$/.test(query)) return null;
  return {
    kind: match[2] as "@" | "#",
    query,
    start: before.length - query.length - 1,
  };
}
