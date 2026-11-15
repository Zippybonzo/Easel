/**
 * What a model wraps around its answer, taken off before the answer reaches the page. The
 * prompts already ask for the content alone; this catches the usual slips anyway: a "Here is
 * the improved text:" lead-in, a sign-off, quotes or a code fence around the whole reply.
 *
 * Run on the text as it streams (`partial: true`), where it holds back an opening line that
 * is still turning into a preamble, so the page never shows "Here is" and then takes it away.
 */

const PREAMBLE =
  /^(?:sure|certainly|of course|absolutely|okay|ok|great|got it|alright|here(?:['’]s| is| are)|below is|below are|i(?:['’]ve| have) (?:rewritten|revised|improved|corrected|fixed|translated|shortened|expanded|summari[sz]ed|made|drafted|written)|this is (?:a|the) (?:revised|rewritten|improved|corrected|translated))\b/i;

const LABEL =
  /^(?:\*\*)?(?:revised|rewritten|improved|corrected|edited|updated|shortened|expanded|simplified|translated|translation|summary|draft|result|output|answer)(?: (?:text|version|draft))?(?:\*\*)?:(?:\*\*)?\s*$/i;

const SIGN_OFF =
  /^(?:let me know|i hope|hope this|feel free|would you like|if you(?:['’]d| would) like|is there anything|want me to)\b/i;

const PAIRS: [string, string][] = [
  ['"', '"'],
  ["“", "”"],
  ["'", "'"],
  ["‘", "’"],
  ["«", "»"],
];

/** A first line that may still become a preamble, while it is being written. */
const PREAMBLE_START =
  /^(?:s(?:u(?:r(?:e)?)?)?|c(?:e(?:r(?:t(?:a(?:i(?:n(?:l(?:y)?)?)?)?)?)?)?)?|o(?:f|k(?:a(?:y)?)?)?|a(?:b|l)?|g(?:r|o)?|h(?:e(?:r(?:e)?)?)?|b(?:e(?:l(?:o(?:w)?)?)?)?|i(?:['’]|\s)?|t(?:h(?:i(?:s)?)?)?)$/i;

export type CleanOptions = {
  partial?: boolean;
  /**
   * The text being reworked. When it opens with a "Here are the steps:" line of its own, or
   * closes with an "If you would like to join…" paragraph, a result that keeps that line is
   * keeping the person's words, not adding a model's preamble or sign-off.
   */
  source?: string;
};

export function cleanResult(raw: string, options: CleanOptions = {}): string {
  const partial = !!options.partial;
  const source = (options.source ?? "").replace(/\r\n?/g, "\n").trim();
  const sourceLead = (source.split("\n", 1)[0] ?? "").trim();
  const ownLead = !!sourceLead && (PREAMBLE.test(sourceLead) || LABEL.test(sourceLead));
  const sourceTail = (source.split(/\n{2,}/).pop() ?? "").trim();
  const ownSignOff = !!sourceTail && SIGN_OFF.test(sourceTail);
  let text = raw.replace(/\r\n?/g, "\n");

  // Hold back an opening line that is still on its way to being "Here is…" or "Sure,".
  if (partial && !ownLead) {
    const firstLine = text.trimStart().split("\n", 1)[0] ?? "";
    const complete = text.trimStart().length > firstLine.length;
    if (!complete) {
      const words = firstLine.trim();
      if (!words) return "";
      const firstWord = words.split(/[\s,.!:]/, 1)[0] ?? "";
      if (
        (words.length <= 120 && PREAMBLE.test(words)) ||
        (words === firstWord && PREAMBLE_START.test(firstWord))
      )
        return "";
    }
  }

  text = text.replace(/^\s*\n/, "").replace(/\s+$/, partial ? "" : "");
  if (!partial) text = text.trim();

  // A fence labelled as Markdown around the whole reply: the content is what is inside. An
  // unlabelled fence is left alone, since code is a fair answer to code.
  const fence = /^\s*(```+|~~~+)[ \t]*(?:markdown|md|text|plaintext)[ \t]*\n/i.exec(text);
  if (fence) {
    const marker = fence[1] as string;
    const body = text.slice(fence[0].length);
    const close = body.lastIndexOf(`\n${marker}`);
    if (close !== -1 && !body.slice(close + 1 + marker.length).trim()) text = body.slice(0, close);
    else if (close === -1) text = body.replace(/\n[`~]{1,3}$/, "");
  }

  // "Here is the improved version:" on a line (or paragraph) of its own, then the content.
  const paragraphs = text.split(/\n{2,}/);
  const lines = text.split("\n");
  const firstLine = (lines[0] ?? "").trim();
  if (ownLead) {
    // The person's own opening line: it stays.
  } else if (
    lines.length > 1 &&
    firstLine.length <= 160 &&
    (PREAMBLE.test(firstLine) || LABEL.test(firstLine)) &&
    /[:.!—–-]\s*$|\*\*$/.test(firstLine) &&
    lines.slice(1).join("\n").trim()
  )
    text = lines
      .slice(1)
      .join("\n")
      .replace(/^\s*\n/, "");
  else if (
    paragraphs.length > 1 &&
    (paragraphs[0] ?? "").length <= 200 &&
    PREAMBLE.test((paragraphs[0] ?? "").trim()) &&
    !/\n/.test((paragraphs[0] ?? "").trim())
  )
    text = paragraphs.slice(1).join("\n\n");

  // A sign-off paragraph: "Let me know if you'd like any changes."
  if (!partial) {
    const parts = text.split(/\n{2,}/);
    while (!ownSignOff && parts.length > 1 && SIGN_OFF.test((parts[parts.length - 1] ?? "").trim()))
      parts.pop();
    text = parts.join("\n\n");
    // A trailing horizontal rule left behind by the sign-off.
    text = text.replace(/\n+(?:---|\*\*\*|___)\s*$/, "").trim();
  }

  // Quotes around the whole reply, when the reply has none of its own inside.
  const trimmed = text.trim();
  for (const [open, close] of PAIRS) {
    if (!trimmed.startsWith(open)) continue;
    const inner = partial && !trimmed.endsWith(close) ? trimmed.slice(1) : null;
    if (inner !== null) {
      if (!inner.includes(close) && !inner.includes("\n\n")) text = inner;
      break;
    }
    if (trimmed.length > 1 && trimmed.endsWith(close)) {
      const body = trimmed.slice(open.length, -close.length);
      if (!body.includes(close) && (open !== "'" || !/\w'\w/.test(body))) text = body;
    }
    break;
  }

  return partial ? hideOpenMarkers(text.replace(/^\s+/, "")) : text.trim();
}

/**
 * While text streams, a `**` or backtick whose partner has not arrived yet would show as a
 * literal for a moment and then vanish. The newest line holds such a marker back until it closes.
 */
function hideOpenMarkers(text: string): string {
  const cut = text.lastIndexOf("\n") + 1;
  let line = text.slice(cut);
  if (/^\s*(```|~~~|\$\$)/.test(line)) return text;
  for (const marker of ["**", "~~", "`"]) {
    const count = line.split(marker).length - 1;
    if (count % 2 === 1) {
      const at = line.lastIndexOf(marker);
      line = line.slice(0, at) + line.slice(at + marker.length);
    }
  }
  // A lone `*` or `_` opening emphasis at the very end of what has arrived.
  line = line.replace(/(^|\s)[*_]$/, "$1");
  return text.slice(0, cut) + line;
}

/** Markdown with nothing but whitespace in it, after cleaning. */
export const isBlankResult = (text: string): boolean => !cleanResult(text).trim();
