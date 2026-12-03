import { CUSTOM_EMOJI_TOKEN, ICON_TOKEN, MENTION_TOKEN, broadcastOf } from "@/lib/chat/format";

/**
 * What the composer shows is plain text ("@Ada Lovelace"); what is sent is a token
 * (`<@userId>`). Picking a suggestion remembers the pair, and sending swaps every remembered
 * label still in the text for its token, longest first so "@Ada Lovelace" wins over "@Ada".
 */
export type MentionPair = { label: string; token: string };

export function toTokens(text: string, pairs: MentionPair[]): string {
  let out = text;
  // Typed by hand, as on Slack: @here, @channel and @everyone ping the room (if you may).
  out = out.replace(/(^|[\s(])@(here|channel|everyone)(?![\p{L}\p{N}_-])/gu, "$1<!$2>");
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
    page?: (id: string) => string | undefined;
  },
): { text: string; pairs: MentionPair[] } {
  const pairs: MentionPair[] = [];
  const text = body
    .replace(MENTION_TOKEN, (token, kind: string, id: string) => {
      if (kind === "!") return `@${broadcastOf(id) ?? id}`;
      const label =
        kind === "@"
          ? `@${names.person(id) ?? "someone"}`
          : kind === "@agent:"
            ? `@${names.agent(id) ?? "agent"}`
            : kind === "@page:"
              ? `@${names.page?.(id) ?? `page-${id.slice(-4)}`}`
              : `#${names.room(id) ?? "channel"}`;
      pairs.push({ label, token });
      return label;
    })
    .replace(CUSTOM_EMOJI_TOKEN, (token, name: string) => {
      pairs.push({ label: `:${name}:`, token });
      return `:${name}:`;
    })
    .replace(ICON_TOKEN, (token, name: string) => {
      pairs.push({ label: `:${name}:`, token });
      return `:${name}:`;
    });
  return { text, pairs };
}

/** The `@que`, `#que` or `:que` being typed right before the caret, if any. */
export function activeTrigger(
  text: string,
  caret: number,
): { kind: "@" | "#" | ":"; query: string; start: number } | null {
  const before = text.slice(0, caret);
  // Emoji by name, as on Discord and Slack: two letters at least, so "a:b" and times stay quiet.
  const emoji = /(^|[\s(])(:)([A-Za-z0-9_+-]{2,32})$/.exec(before);
  if (emoji) {
    const query = emoji[3]!;
    return { kind: ":", query, start: before.length - query.length - 1 };
  }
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

/** A Markdown mark around the selection, a quote on its lines, or a link. */
export type FormatWrap = [string, string] | "quote" | "link";

/** Wraps (or unwraps) the selection with a Markdown mark; returns the new text and selection. */
export function applyFormat(
  text: string,
  start: number,
  end: number,
  format: FormatWrap,
): { text: string; start: number; end: number } {
  if (format === "quote") {
    const from = text.lastIndexOf("\n", start - 1) + 1;
    const to = end > start && text[end - 1] === "\n" ? end - 1 : end;
    const lines = text.slice(from, to).split("\n");
    const quoted = lines.every((l) => l.startsWith("> "));
    const next = lines.map((l) => (quoted ? l.slice(2) : `> ${l}`)).join("\n");
    const delta = next.length - (to - from);
    return { text: text.slice(0, from) + next + text.slice(to), start: from, end: to + delta };
  }
  if (format === "link") {
    const label = text.slice(start, end) || "link";
    const insert = `[${label}](https://)`;
    const urlAt = start + label.length + 3;
    return { text: text.slice(0, start) + insert + text.slice(end), start: urlAt, end: urlAt + 8 };
  }
  const [open, close] = format;
  const inner = text.slice(start, end);
  // Already wrapped (marks just outside the selection): take them off.
  if (
    text.slice(start - open.length, start) === open &&
    text.slice(end, end + close.length) === close
  )
    return {
      text: text.slice(0, start - open.length) + inner + text.slice(end + close.length),
      start: start - open.length,
      end: end - open.length,
    };
  return {
    text: text.slice(0, start) + open + inner + close + text.slice(end),
    start: start + open.length,
    end: end + open.length,
  };
}
