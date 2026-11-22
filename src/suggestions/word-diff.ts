/**
 * Word-level differences between two strings, for showing a suggested rewrite in place: what
 * stays, what goes (struck through) and what arrives (underlined). Words, the spaces between
 * them and punctuation are separate tokens, so "the cat sat" → "the dog sat" marks one word,
 * not the whole line.
 */

export type DiffOp = { type: "eq" | "ins" | "del"; text: string };

const TOKEN = /\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_'’-]/gu;

export const tokenize = (text: string): string[] => text.match(TOKEN) ?? [];

/** Above this many token pairs the comparison isn't worth it: the change is shown as a whole. */
const MAX_CELLS = 250_000;

export function wordDiff(before: string, after: string): DiffOp[] | null {
  if (before === after) return before ? [{ type: "eq", text: before }] : [];
  const a = tokenize(before);
  const b = tokenize(after);
  // Common ends first: most edits touch the middle of a line, and this keeps the table small.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > MAX_CELLS) return null;

  // Longest common subsequence over the middle.
  const n = midA.length;
  const m = midB.length;
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i]![j] =
        midA[i] === midB[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);

  const ops: DiffOp[] = [];
  const push = (type: DiffOp["type"], text: string) => {
    if (!text) return;
    const last = ops[ops.length - 1];
    if (last?.type === type) last.text += text;
    else ops.push({ type, text });
  };
  push("eq", a.slice(0, start).join(""));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && midA[i] === midB[j]) {
      push("eq", midA[i]!);
      i++;
      j++;
    } else if (j < m && (i >= n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) push("ins", midB[j++]!);
    else push("del", midA[i++]!);
  }
  push("eq", a.slice(endA).join(""));
  return tidy(ops);
}

/**
 * A lone space kept between two changes reads as noise ("~~quick~~ __slow__ ~~brown~~
 * __red__"): it is folded into the change on both sides, so the reader sees one phrase replaced.
 * Deletions are put before insertions in each run, as a reader expects.
 */
function tidy(ops: DiffOp[]): DiffOp[] {
  const out: DiffOp[] = [];
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k]!;
    const prev = ops[k - 1];
    const next = ops[k + 1];
    if (
      op.type === "eq" &&
      /^\s+$/.test(op.text) &&
      prev &&
      next &&
      prev.type !== "eq" &&
      next.type !== "eq"
    ) {
      out.push({ type: "del", text: op.text }, { type: "ins", text: op.text });
      continue;
    }
    out.push({ ...op });
  }
  const merged: DiffOp[] = [];
  let run: DiffOp[] = [];
  const flush = () => {
    const del = run
      .filter((o) => o.type === "del")
      .map((o) => o.text)
      .join("");
    const ins = run
      .filter((o) => o.type === "ins")
      .map((o) => o.text)
      .join("");
    if (del) merged.push({ type: "del", text: del });
    if (ins) merged.push({ type: "ins", text: ins });
    run = [];
  };
  for (const op of out) {
    if (op.type === "eq") {
      flush();
      const last = merged[merged.length - 1];
      if (last?.type === "eq") last.text += op.text;
      else merged.push(op);
    } else run.push(op);
  }
  flush();
  return merged;
}

/** Whether a diff changes anything at all. */
export const changes = (ops: DiffOp[] | null): boolean =>
  !ops || ops.some((op) => op.type !== "eq");
