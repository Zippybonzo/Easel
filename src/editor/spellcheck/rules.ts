/**
 * The writing checks that need no dictionary: grammar slips and wordy or vague phrasing. Pure
 * functions over one block's plain text, so they're cheap to run and easy to test. Spelling
 * lives in dictionary.ts. Each rule is deliberately conservative: a squiggle that's wrong
 * teaches people to ignore the squiggles that are right.
 */

export type IssueKind = "spelling" | "grammar" | "clarity";

export type TextIssue = {
  kind: IssueKind;
  /** The underlined range, as offsets into the text that was checked. */
  from: number;
  to: number;
  /** One line shown in the hover card. */
  message: string;
  /** Replacements to offer, best first. An empty `text` means "remove it". */
  fixes: { label: string; from: number; to: number; text: string }[];
};

const WORD = "[A-Za-z\\u00C0-\\u024F]+(?:['’][A-Za-z]+)?";

function matchCase(original: string, replacement: string): string {
  if (!replacement) return replacement;
  if (original.length > 1 && original === original.toUpperCase() && /[A-Z]/.test(original))
    return replacement.toUpperCase();
  if (/^[A-Z]/.test(original)) return replacement[0].toUpperCase() + replacement.slice(1);
  return replacement;
}

/** Take a word out along with one neighbouring space, so no double space is left behind. */
function removalRange(text: string, from: number, to: number): { from: number; to: number } {
  if (text[to] === " ") return { from, to: to + 1 };
  if (from > 0 && text[from - 1] === " ") return { from: from - 1, to };
  return { from, to };
}

type Phrase = { re: RegExp; to: string; message: string };

/** Longer phrases first so "in order to" isn't half-eaten by something shorter. */
const WORDY: [string, string][] = [
  ["due to the fact that", "because"],
  ["in spite of the fact that", "although"],
  ["despite the fact that", "although"],
  ["at this point in time", "now"],
  ["at the present time", "now"],
  ["in the event that", "if"],
  ["in the near future", "soon"],
  ["until such time as", "until"],
  ["for the purpose of", "for"],
  ["in close proximity to", "near"],
  ["a large number of", "many"],
  ["a majority of", "most"],
  ["the majority of", "most"],
  ["with regard to", "about"],
  ["with respect to", "about"],
  ["has the ability to", "can"],
  ["have the ability to", "can"],
  ["is able to", "can"],
  ["are able to", "can"],
  ["in order to", "to"],
  ["each and every", "every"],
  ["first and foremost", "first"],
  ["on a daily basis", "daily"],
  ["on a regular basis", "regularly"],
  ["on a weekly basis", "weekly"],
  ["make use of", "use"],
  ["give consideration to", "consider"],
  ["is in need of", "needs"],
  ["whether or not", "whether"],
  ["prior to", "before"],
  ["subsequent to", "after"],
  ["a number of", "several"],
  ["utilize", "use"],
  ["utilise", "use"],
  ["commence", "start"],
  ["irregardless", "regardless"],
];

const WORDY_RULES: Phrase[] = WORDY.map(([phrase, to]) => ({
  re: new RegExp(`\\b${phrase.replace(/ /g, "\\s+")}\\b`, "gi"),
  to,
  message: "Wordy. A shorter phrase says the same thing.",
}));

/** Padding that adds length and no meaning. Offered for removal, never forced. */
const FILLER = /\b(very|really|basically|essentially)\b/gi;

/** "Needless to say" and friends: openers a sentence reads better without. */
const OPENERS =
  /\b(needless to say|it is important to note that|it should be noted that|it goes without saying that)\s*,?\s*/gi;

const ABBREVIATIONS = new Set([
  "e.g",
  "i.e",
  "etc",
  "vs",
  "cf",
  "approx",
  "fig",
  "no",
  "mr",
  "mrs",
  "ms",
  "dr",
  "st",
  "jr",
  "sr",
  "inc",
  "ltd",
  "co",
  "prof",
  "est",
  "dept",
  "min",
  "max",
]);

/** Words that start with a vowel letter but a consonant sound, so "a" is right. */
const A_BEFORE_VOWEL = /^(uni(?!n|mp)|use|usu|uti|ubiq|ura|eu|one|once|ewe)/i;
/** Words that start with a consonant letter but a vowel sound, so "an" is right. */
const AN_BEFORE_CONSONANT = /^(hour|honest|honou?r|heir|herb)/i;

type Rule = (text: string, push: (issue: TextIssue) => void) => void;

const repeatedWord: Rule = (text, push) => {
  const re = new RegExp(`\\b(${WORD})(\\s+)(${WORD})\\b`, "gi");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [, first, gap, second] = m;
    // Lookahead can't consume the second word or "a a a" would be missed; step back instead.
    re.lastIndex = m.index + first.length + gap.length;
    if (first.toLowerCase() !== second.toLowerCase()) continue;
    if (/^(had|that|so|no|bye|ha|la|yeah|very|well|go)$/i.test(first)) continue;
    if (first.length < 2) continue;
    const from = m.index + first.length + gap.length;
    const to = from + second.length;
    const gone = { from: m.index + first.length, to };
    push({
      kind: "grammar",
      from,
      to,
      message: `Repeated word: “${second}”.`,
      fixes: [{ label: "Remove", ...gone, text: "" }],
    });
  }
};

const articles: Rule = (text, push) => {
  const re = /\b(a|an)(\s+)([A-Za-z][A-Za-z'’-]*)/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [, article, gap, next] = m;
    re.lastIndex = m.index + article.length + gap.length;
    // Acronyms and initialisms ("an SQL", "a URL") are read aloud letter by letter or as a word.
    // Either way only the writer knows, so leave them alone.
    if (next.length > 1 && next === next.toUpperCase()) continue;
    const lower = article.toLowerCase();
    const startsVowel = /^[aeiou]/i.test(next);
    let want: string | null = null;
    if (lower === "a" && startsVowel && !A_BEFORE_VOWEL.test(next)) want = "an";
    else if (lower === "an" && !startsVowel && !AN_BEFORE_CONSONANT.test(next)) want = "a";
    if (!want) continue;
    push({
      kind: "grammar",
      from: m.index,
      to: m.index + article.length,
      message: `Use “${want}” before “${next}”.`,
      fixes: [
        {
          label: matchCase(article, want),
          from: m.index,
          to: m.index + article.length,
          text: matchCase(article, want),
        },
      ],
    });
  }
};

/** Mistakes where the words are all real, so a dictionary can't catch them. */
const CONFUSED: { re: RegExp; to: string; message: string }[] = [
  {
    re: /\b(should|could|would|must|might)\s+of\b/gi,
    to: "$1 have",
    message: "Say “have” here, not “of”.",
  },
  {
    re: /\b(better|worse|more|less|fewer|rather|larger|smaller|bigger|greater|other)\s+then\b/gi,
    to: "$1 than",
    message: "Use “than” to compare.",
  },
  { re: /\bto\s+(much|many)\b/gi, to: "too $1", message: "Use “too” to mean “excessively”." },
  { re: /\btheir\s+(is|are|was|were)\b/gi, to: "there $1", message: "Use “there” here." },
  { re: /\bthere\s+(own|house|car|team|friends)\b/gi, to: "their $1", message: "Use “their”." },
  { re: /\byour\s+(welcome)\b/gi, to: "you’re $1", message: "Use “you’re” (you are)." },
  { re: /\b(have|has|had)\s+went\b/gi, to: "$1 gone", message: "Use “gone” after “$1”." },
  { re: /\b(they|we|you)\s+was\b/gi, to: "$1 were", message: "Use “were” with “$1”." },
  {
    re: /\b(he|she|it)\s+don['’]t\b/gi,
    to: "$1 doesn’t",
    message: "Use “doesn’t” with “$1”.",
  },
  { re: /\bwould\s+of\s+been\b/gi, to: "would have been", message: "Say “would have”." },
  { re: /\balot\b/gi, to: "a lot", message: "“A lot” is two words." },
  { re: /\bdefinate(ly)?\b/gi, to: "definite$1", message: "Spelled “definite”." },
];

const confused: Rule = (text, push) => {
  for (const rule of CONFUSED) {
    rule.re.lastIndex = 0;
    for (let m = rule.re.exec(text); m; m = rule.re.exec(text)) {
      const raw = m[0];
      const to = rule.to.replace(/\$(\d)/g, (_, n) => m[Number(n)] ?? "");
      const fixed = matchCase(raw, to);
      rule.re.lastIndex = m.index + raw.length;
      push({
        kind: "grammar",
        from: m.index,
        to: m.index + raw.length,
        message: rule.message.replace(/\$1/g, (m[1] ?? "").toLowerCase()),
        fixes: [{ label: fixed, from: m.index, to: m.index + raw.length, text: fixed }],
      });
    }
  }
};

const capitals: Rule = (text, push) => {
  // A new sentence starting in lower case. Never the very start of the block: list items and
  // headings are often written that way on purpose.
  const re = /([.!?])(\s+)([a-z][A-Za-z'’]*)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [, mark, gap, word] = m;
    const stop = m.index;
    // The token the full stop ends: "e.g.", "Dr.", "etc." and a bare "." after a number or
    // initial are not sentence ends.
    const before = text.slice(0, stop + 1).match(/([A-Za-z0-9.]+)\.?$/);
    const token = (before?.[1] ?? "").replace(/\.$/, "").toLowerCase();
    if (mark === "." && (ABBREVIATIONS.has(token) || /^\d+$/.test(token) || token.length === 1))
      continue;
    if (mark === "." && /\w\.\w/.test(text.slice(Math.max(0, stop - 4), stop + 2))) continue;
    const from = m.index + mark.length + gap.length;
    const fix = word[0].toUpperCase() + word.slice(1);
    push({
      kind: "grammar",
      from,
      to: from + word.length,
      message: "Start a sentence with a capital letter.",
      fixes: [{ label: fix, from, to: from + word.length, text: fix }],
    });
  }

  const me = /(^|[\s(“"])(i)(?=$|[\s,;:!?)”"]|['’](?:m|ve|ll|d)\b)/g;
  for (let m = me.exec(text); m; m = me.exec(text)) {
    const from = m.index + m[1].length;
    push({
      kind: "grammar",
      from,
      to: from + 1,
      message: "Capitalise “I”.",
      fixes: [{ label: "I", from, to: from + 1, text: "I" }],
    });
  }
};

const wordy: Rule = (text, push) => {
  for (const { re, to, message } of WORDY_RULES) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const fixed = matchCase(m[0], to);
      push({
        kind: "clarity",
        from: m.index,
        to: m.index + m[0].length,
        message,
        fixes: [{ label: fixed, from: m.index, to: m.index + m[0].length, text: fixed }],
      });
    }
  }
  for (let m = OPENERS.exec(text); m; m = OPENERS.exec(text)) {
    const phrase = m[0].replace(/[\s,]+$/, "");
    const next = text.slice(m.index + m[0].length);
    const fix = next ? next[0].toUpperCase() : "";
    push({
      kind: "clarity",
      from: m.index,
      to: m.index + phrase.length,
      message: "This opener adds little. The sentence stands without it.",
      fixes: [
        {
          label: "Remove",
          from: m.index,
          to: m.index + m[0].length + (next ? 1 : 0),
          text: m.index === 0 || /[.!?]\s$/.test(text.slice(0, m.index)) ? fix : (next[0] ?? ""),
        },
      ],
    });
  }
  FILLER.lastIndex = 0;
  for (let m = FILLER.exec(text); m; m = FILLER.exec(text)) {
    const gone = removalRange(text, m.index, m.index + m[0].length);
    push({
      kind: "clarity",
      from: m.index,
      to: m.index + m[0].length,
      message: `“${m[0]}” rarely adds anything. Try a stronger word, or cut it.`,
      fixes: [{ label: "Remove", ...gone, text: "" }],
    });
  }
};

const INTRO =
  "however|therefore|moreover|furthermore|meanwhile|nevertheless|nonetheless|otherwise|additionally|consequently|unfortunately|fortunately|finally|firstly|secondly|thirdly|honestly|overall|anyway|instead|for example|for instance|in addition|in conclusion|in fact|in short|as a result|on the other hand|of course|by the way|that said";

/** Verbs that take a clause ("they said we should go"), where a comma before it would be wrong. */
const CLAUSE_TAKERS =
  /\b(said|says|say|think|thought|know|knew|believe|hope|guess|told|asked|wonder|realized|realised|noticed|mean|means|feel|felt|that|whether|why|how)\b/i;

/**
 * Commas: the ones missing after an opener or an opening clause, stray ones, and spacing around
 * them. Rule-based on purpose: there is no dictionary for punctuation, so each check only fires
 * on a shape that's almost always wrong.
 */
const commas: Rule = (text, push) => {
  const insertAfter = (end: number, from: number, message: string) =>
    push({
      kind: "grammar",
      from,
      to: end,
      message,
      fixes: [
        { label: `${text.slice(from, end)},`, from, to: end, text: `${text.slice(from, end)},` },
      ],
    });

  // "However we left" -> "However, we left", at a sentence start or after a semicolon.
  const intro = new RegExp(
    `(^|[.!?;]\\s+)(${INTRO.replace(/ /g, "\\s+")})(?=\\s+(?!of\\b)[A-Za-z])`,
    "gi",
  );
  for (let m = intro.exec(text); m; m = intro.exec(text)) {
    const from = m.index + m[1].length;
    const end = from + m[2].length;
    if (/^instead$/i.test(m[2]) && /^\s+of\b/i.test(text.slice(end))) continue;
    insertAfter(end, from, `Add a comma after “${m[2]}”.`);
  }

  // "If you want to go we can leave" -> comma before "we".
  const clause =
    /(^|[.!?]\s+)(if|when|whenever|although|though|while|unless|once|after|before|because|since)\s+((?:[A-Za-z'\u2019]+\s+){1,7}?)(?=(?:we|you|i|they|he|she|it|there)\s+(?:will|can|could|should|would|may|might|must|need|have|had|are|were|do|did|am|is|was|[a-z]+['\u2019](?:ll|d|re)|can['\u2019]t|won['\u2019]t)\b)/gi;
  for (let m = clause.exec(text); m; m = clause.exec(text)) {
    const between = m[3];
    if (CLAUSE_TAKERS.test(between)) continue;
    const at = m.index + m[0].length;
    // The word before the gap gets the comma.
    const prev = text.slice(0, at).match(/([A-Za-z'\u2019]+)\s+$/);
    if (!prev || prev.index === undefined) continue;
    const from = prev.index;
    const end = from + prev[1].length;
    push({
      kind: "grammar",
      from,
      to: end,
      message: "Add a comma after an opening clause.",
      fixes: [{ label: `${prev[1]},`, from, to: end, text: `${prev[1]},` }],
    });
  }

  // Comma after words that shouldn't take one.
  const stray = /\b(such as|because|including),(?=\s)/gi;
  for (let m = stray.exec(text); m; m = stray.exec(text)) {
    const end = m.index + m[0].length;
    push({
      kind: "grammar",
      from: end - 1,
      to: end,
      message: `No comma needed after “${m[1].toLowerCase()}”.`,
      fixes: [{ label: "Remove", from: end - 1, to: end, text: "" }],
    });
  }

  // ",," and a comma straight before the full stop.
  const doubled = /,{2,}|,(?=\.(?!\.))/g;
  for (let m = doubled.exec(text); m; m = doubled.exec(text)) {
    const to = m.index + m[0].length;
    push({
      kind: "grammar",
      from: m.index,
      to,
      message: "Extra comma.",
      fixes: [
        {
          label: "Remove",
          from: m.index,
          to: to,
          text: m[0].length > 1 && m[0][1] === "," ? "," : "",
        },
      ],
    });
  }

  // "word , word": the space belongs after the comma, not before it.
  const spaceBefore = /(?<=[A-Za-z0-9\u00C0-\u024F)”"'])( +)(?=,(?:\s|$))/g;
  for (let m = spaceBefore.exec(text); m; m = spaceBefore.exec(text)) {
    push({
      kind: "grammar",
      from: m.index,
      to: m.index + m[1].length + 1,
      message: "No space before a comma.",
      fixes: [{ label: "Close the gap", from: m.index, to: m.index + m[1].length, text: "" }],
    });
  }

  // "word,word": a space after the comma. Digits either side are a number ("1,000").
  const noSpace = /(?<=[A-Za-z\u00C0-\u024F]),(?=[A-Za-z\u00C0-\u024F])/g;
  for (let m = noSpace.exec(text); m; m = noSpace.exec(text)) {
    push({
      kind: "grammar",
      from: m.index,
      to: m.index + 1,
      message: "Add a space after the comma.",
      fixes: [{ label: ", ", from: m.index, to: m.index + 1, text: ", " }],
    });
  }
};

const RULES: Rule[] = [repeatedWord, articles, confused, capitals, commas, wordy];

/** Every grammar and clarity issue in one block of text, in order, without overlaps. */
export function checkWriting(text: string): TextIssue[] {
  const found: TextIssue[] = [];
  for (const rule of RULES) rule(text, (issue) => found.push(issue));
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  const out: TextIssue[] = [];
  for (const issue of found) {
    const last = out[out.length - 1];
    if (last && issue.from < last.to) continue;
    out.push(issue);
  }
  return out;
}
