import { mentionText } from "@/lib/block-schema";
import DiffMatchPatch from "diff-match-patch";

/** Style added to inline runs in the history view: "ins" for added text, "del" for removed. */
export const DIFF_STYLE = "versionDiff";

export type DiffMark = "ins" | "del";
export type ChangeKind = "added" | "removed" | "changed";

type Styles = Record<string, true | string>;
type Inline = Record<string, any>;

export type DiffBlock = {
  id: string;
  type: string;
  props: Record<string, unknown>;
  content?: any;
  children: DiffBlock[];
};

export type DocumentDiff = {
  blocks: DiffBlock[];
  changes: Record<string, ChangeKind>;
  counts: Record<ChangeKind, number>;
};

export type TextPiece = { text: string; mark?: DiffMark };

const EQUAL = 0;

const INSERT = 1;
const LAYOUT_BLOCKS = new Set(["column", "columnList"]);

const isRecord = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

const isTable = (content: unknown): content is { type: "tableContent"; rows: any[] } =>
  isRecord(content) && content.type === "tableContent" && Array.isArray(content.rows);

function engine(timeout: number): DiffMatchPatch {
  const dmp = new DiffMatchPatch();
  dmp.Diff_Timeout = timeout;
  return dmp;
}

/**
 * Hands out one private-use character per distinct token, so that inline atoms (mentions,
 * equations) and astral characters such as emoji each occupy exactly one code unit and can
 * never be split by the character diff.
 */
class Alphabet {
  private next = 0xe000;
  private readonly codes = new Map<string, string>();
  code(key: string): string {
    let ch = this.codes.get(key);
    if (!ch) {
      ch = String.fromCharCode(this.next++);
      if (this.next > 0xf8ff) this.next = 0xe000;
      this.codes.set(key, ch);
    }
    return ch;
  }
}

type Unit = { ch: string; text: string; styles: Styles; href: string | null; node?: Inline };

function toUnits(content: unknown, alphabet: Alphabet): Unit[] {
  const out: Unit[] = [];
  const visit = (nodes: unknown, href: string | null) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!isRecord(node)) continue;
      if (node.type === "text") {
        const styles: Styles = isRecord(node.styles) ? node.styles : {};
        for (const char of String(node.text ?? "")) {
          const code = char.codePointAt(0) ?? 0;
          const plain = char.length === 1 && (code < 0xe000 || code > 0xf8ff);
          out.push({
            ch: plain ? char : alphabet.code(`c:${char}`),
            text: char,
            styles,
            href,
          });
        }
      } else if (node.type === "link") {
        visit(node.content, typeof node.href === "string" ? node.href : href);
      } else {
        out.push({ ch: alphabet.code(`n:${stable(node)}`), text: "", styles: {}, href, node });
      }
    }
  };
  visit(content, null);
  return out;
}

const atomText = (node: Inline): string => {
  if (node.type === "mention") return mentionText(node.props);
  if (typeof node.props?.latex === "string") return node.props.latex;
  return "";
};

type Piece = Unit & { mark?: DiffMark };

const sameStyles = (a: Styles, b: Styles) => stable(a) === stable(b);

function fromPieces(pieces: Piece[]): Inline[] {
  const out: Inline[] = [];
  const push = (text: string, styles: Styles, href: string | null) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (href) {
      if (last?.type === "link" && last.href === href) {
        const tail = last.content[last.content.length - 1];
        if (tail && sameStyles(tail.styles, styles)) tail.text += text;
        else last.content.push({ type: "text", text, styles });
      } else out.push({ type: "link", href, content: [{ type: "text", text, styles }] });
      return;
    }
    if (last?.type === "text" && sameStyles(last.styles, styles)) last.text += text;
    else out.push({ type: "text", text, styles });
  };
  for (const piece of pieces) {
    const styles = piece.mark ? { ...piece.styles, [DIFF_STYLE]: piece.mark } : piece.styles;
    if (!piece.node) push(piece.text, styles, piece.href);
    else if (piece.mark === "del") push(atomText(piece.node), styles, piece.href);
    else out.push(piece.node);
  }
  return out;
}

export function diffInline(
  previous: unknown,
  current: unknown,
): { content: Inline[]; changed: boolean } {
  const alphabet = new Alphabet();
  const before = toUnits(previous, alphabet);
  const after = toUnits(current, alphabet);
  const dmp = engine(0.5);
  const diffs = dmp.diff_main(before.map((u) => u.ch).join(""), after.map((u) => u.ch).join(""));
  dmp.diff_cleanupSemantic(diffs);
  const pieces: Piece[] = [];
  let changed = false;
  let i = 0;
  let j = 0;
  for (const diff of diffs) {
    const op = diff[0];
    const length = diff[1].length;
    for (let k = 0; k < length; k++) {
      if (op === EQUAL) {
        const was = before[i++]!;
        const now = after[j++]!;
        if (!sameStyles(was.styles, now.styles) || was.href !== now.href) changed = true;
        pieces.push(now);
      } else if (op === INSERT) {
        changed = true;
        pieces.push({ ...after[j++]!, mark: "ins" });
      } else {
        changed = true;
        pieces.push({ ...before[i++]!, mark: "del" });
      }
    }
  }
  return { content: fromPieces(pieces), changed };
}

function markInline(content: unknown, mark: DiffMark): Inline[] {
  return fromPieces(toUnits(content, new Alphabet()).map((unit) => ({ ...unit, mark })));
}

const cellContent = (cell: unknown): unknown =>
  isRecord(cell) && "content" in cell ? cell.content : cell;

const withCellContent = (cell: unknown, content: Inline[]): unknown =>
  isRecord(cell) && "content" in cell ? { ...cell, content } : content;

function markContent(content: unknown, mark: DiffMark): unknown {
  if (Array.isArray(content)) return markInline(content, mark);
  if (isTable(content))
    return {
      ...content,
      rows: content.rows.map((row: any) => ({
        ...row,
        cells: (row?.cells ?? []).map((cell: unknown) =>
          withCellContent(cell, markInline(cellContent(cell), mark)),
        ),
      })),
    };
  return content;
}

function diffTable(
  previous: { rows: any[] },
  current: { type: "tableContent"; rows: any[] },
): { content: unknown; changed: boolean } {
  const sameShape =
    previous.rows.length === current.rows.length &&
    current.rows.every(
      (row: any, r: number) => (row?.cells?.length ?? 0) === (previous.rows[r]?.cells?.length ?? 0),
    );
  if (!sameShape) return { content: current, changed: true };
  let changed = false;
  const rows = current.rows.map((row: any, r: number) => ({
    ...row,
    cells: (row?.cells ?? []).map((cell: unknown, c: number) => {
      const was = previous.rows[r].cells[c];
      const result = diffInline(cellContent(was), cellContent(cell));
      if (result.changed) changed = true;
      const { content: _wasContent, ...wasRest } = isRecord(was) ? was : ({} as any);
      const { content: _nowContent, ...nowRest } = isRecord(cell) ? cell : ({} as any);
      if (stable(wasRest) !== stable(nowRest)) changed = true;
      return withCellContent(cell, result.content);
    }),
  }));
  return { content: { ...current, rows }, changed };
}

type Context = {
  previousById: Map<string, DiffBlock>;
  currentIds: Set<string>;
  changes: Record<string, ChangeKind>;
};

function collect(blocks: DiffBlock[], into: Map<string, DiffBlock>) {
  for (const block of blocks) {
    into.set(block.id, block);
    collect(block.children ?? [], into);
  }
}

function record(ctx: Context, block: DiffBlock, kind: ChangeKind) {
  if (!LAYOUT_BLOCKS.has(block.type)) ctx.changes[block.id] = kind;
}

function added(block: DiffBlock, ctx: Context): DiffBlock {
  record(ctx, block, "added");
  return {
    ...block,
    content: markContent(block.content, "ins"),
    children: mergeLevel([], block.children ?? [], ctx),
  };
}

function removed(block: DiffBlock, ctx: Context): DiffBlock {
  record(ctx, block, "removed");
  return {
    ...block,
    content: markContent(block.content, "del"),
    children: (block.children ?? [])
      .filter((child) => !ctx.currentIds.has(child.id))
      .map((child) => removed(child, ctx)),
  };
}

function compared(previous: DiffBlock, current: DiffBlock, ctx: Context): DiffBlock {
  const children = mergeLevel(previous.children ?? [], current.children ?? [], ctx);
  let changed = previous.type !== current.type || stable(previous.props) !== stable(current.props);
  let content = current.content;
  if (Array.isArray(previous.content) && Array.isArray(current.content)) {
    const result = diffInline(previous.content, current.content);
    content = result.content;
    changed ||= result.changed;
  } else if (isTable(previous.content) && isTable(current.content)) {
    const result = diffTable(previous.content, current.content);
    content = result.content;
    changed ||= result.changed;
  } else if (stable(previous.content) !== stable(current.content)) changed = true;
  if (changed) record(ctx, current, "changed");
  return { ...current, content, children };
}

function mergeLevel(previous: DiffBlock[], current: DiffBlock[], ctx: Context): DiffBlock[] {
  const here = new Set(current.map((block) => block.id));
  const kept = previous.filter((block) => here.has(block.id) || !ctx.currentIds.has(block.id));
  const codes = new Map<string, string>();
  let next = 0x100;
  const code = (id: string) => {
    let ch = codes.get(id);
    if (!ch) {
      if (next === 0xd800) next = 0xe000;
      ch = String.fromCharCode(next++);
      codes.set(id, ch);
    }
    return ch;
  };
  const diffs = engine(0).diff_main(
    kept.map((block) => code(block.id)).join(""),
    current.map((block) => code(block.id)).join(""),
    false,
  );
  const out: DiffBlock[] = [];
  let i = 0;
  let j = 0;
  for (const diff of diffs) {
    const op = diff[0];
    for (let k = 0; k < diff[1].length; k++) {
      if (op === EQUAL) {
        out.push(compared(kept[i++]!, current[j++]!, ctx));
      } else if (op === INSERT) {
        const block = current[j++]!;
        const before = ctx.previousById.get(block.id);
        out.push(before ? compared(before, block, ctx) : added(block, ctx));
      } else {
        const block = kept[i++]!;
        if (!here.has(block.id)) out.push(removed(block, ctx));
      }
    }
  }
  return out;
}

/**
 * Merges two versions of a document into one tree for display: blocks only in `previous` are
 * kept in place and marked removed, blocks only in `current` are marked added, and blocks in
 * both carry inline insertions and deletions as DIFF_STYLE runs. Blocks are matched by id, so a
 * block that moved is compared with where it came from rather than shown twice.
 */
export function diffDocuments(previous: DiffBlock[], current: DiffBlock[]): DocumentDiff {
  const previousById = new Map<string, DiffBlock>();
  collect(previous, previousById);
  const currentById = new Map<string, DiffBlock>();
  collect(current, currentById);
  const ctx: Context = { previousById, currentIds: new Set(currentById.keys()), changes: {} };
  const blocks = mergeLevel(previous, current, ctx);
  const counts: Record<ChangeKind, number> = { added: 0, removed: 0, changed: 0 };
  for (const kind of Object.values(ctx.changes)) counts[kind]++;
  return { blocks, changes: ctx.changes, counts };
}

export function diffText(previous: string, current: string): TextPiece[] {
  const { content } = diffInline(
    [{ type: "text", text: previous, styles: {} }],
    [{ type: "text", text: current, styles: {} }],
  );
  return content.map((node) => {
    const mark = node.styles?.[DIFF_STYLE] as DiffMark | undefined;
    return mark ? { text: node.text, mark } : { text: node.text };
  });
}

export const sameValue = (a: unknown, b: unknown): boolean => stable(a) === stable(b);
