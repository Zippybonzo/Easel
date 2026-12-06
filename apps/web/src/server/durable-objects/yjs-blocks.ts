import * as Y from "yjs";
import {
  type BlockJson,
  type BlockSchemaManifest,
  EASEL_BLOCK_SCHEMA,
  type InlineNode,
  type PropSchema,
  type StyledText,
  type Styles,
  TABLE_CELL_PROPS,
  type TableContentJson,
  coerceType,
  isBlankBlock,
  isBlankDocument,
  normaliseBlocks,
  normaliseInline,
  sameStyles,
} from "../../lib/block-schema";
import { isId } from "../../lib/ids";
import { fileIdsInText } from "../../lib/urls";
import { type ReminderRow, collectReminder } from "../reminders/extract";

export type { BlockJson };
export { isBlankDocument };

type Attrs = Record<string, any>;
type Element = Y.XmlElement<Attrs>;

const CONTAINER = "blockContainer";
const GROUP = "blockGroup";
const COLUMN_LIST = "columnList";
const COLUMN = "column";
const TABLE_ROW = "tableRow";
const TABLE_CELL = "tableCell";
const TABLE_HEADER = "tableHeader";
const TABLE_PARAGRAPH = "tableParagraph";
const HARD_BREAK = "hardBreak";
const COLOUR_PROPS = ["textColor", "backgroundColor"];
const EDITOR_MARKS = new Set(["link", "comment", "insertion", "deletion", "modification"]);
const LINK_ATTRS = {
  target: "_blank",
  rel: "noopener noreferrer nofollow",
  class: null,
  title: null,
};
const MARK_HASH = /(.*)(--[a-zA-Z0-9+/=]{8})$/;
const FILE_URL = /^\/api\/files\/([0-9A-HJKMNP-TV-Z]{26})(?:[/?#]|$)/;

const schema = EASEL_BLOCK_SCHEMA;

const markName = (attribute: string) => MARK_HASH.exec(attribute)?.[1] ?? attribute;

const isRecord = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isText = (node: InlineNode | undefined): node is StyledText => node?.type === "text";

function elements(parent: Y.XmlElement | Y.XmlFragment): Element[] {
  const out: Element[] = [];
  for (const child of parent.toArray())
    if (child instanceof Y.XmlElement) out.push(child as Element);
  return out;
}

function readText(text: Y.XmlText, out: any[]): void {
  for (const op of text.toDelta() as { insert: unknown; attributes?: Attrs }[]) {
    if (typeof op.insert !== "string") continue;
    const styles: Attrs = {};
    let href: string | null = null;
    for (const [attribute, value] of Object.entries(op.attributes ?? {})) {
      const name = markName(attribute);
      if (name === "link") href = typeof value === "string" ? value : (value?.href ?? null);
      else styles[name] = value;
    }
    const node = { type: "text", text: op.insert, styles };
    out.push(href ? { type: "link", href, content: [node] } : node);
  }
}

function readInline(parent: Y.XmlElement): any[] {
  const out: any[] = [];
  for (const child of parent.toArray()) {
    if (child instanceof Y.XmlText) readText(child, out);
    else if (child instanceof Y.XmlElement) {
      if (child.nodeName === HARD_BREAK) out.push({ type: HARD_BREAK });
      else if (child.nodeName === TABLE_PARAGRAPH) out.push(...readInline(child));
      else out.push({ type: child.nodeName, props: { ...child.getAttributes() } });
    }
  }
  return out;
}

function readCell(cell: Element): InlineNode[] {
  const content: InlineNode[] = [];
  for (const child of cell.toArray()) {
    const raw: any[] = [];
    if (child instanceof Y.XmlElement && child.nodeName === TABLE_PARAGRAPH)
      raw.push(...readInline(child));
    else if (child instanceof Y.XmlText) readText(child, raw);
    else continue;
    const part = normaliseInline(raw, schema);
    const last = content[content.length - 1];
    const first = part[0];
    if (isText(last) && isText(first) && sameStyles(last.styles, first.styles)) {
      last.text += `\n${first.text}`;
      content.push(...part.slice(1));
    } else content.push(...part);
  }
  return content;
}

function readTable(table: Element): TableContentJson {
  const rows: any[] = [];
  const headers: boolean[][] = [];
  const columnWidths: (number | undefined)[] = [];
  elements(table)
    .filter((row) => row.nodeName === TABLE_ROW)
    .forEach((row, rowIndex) => {
      const cells = elements(row).filter(
        (cell) => cell.nodeName === TABLE_CELL || cell.nodeName === TABLE_HEADER,
      );
      headers[rowIndex] = cells.map((cell) => cell.nodeName === TABLE_HEADER);
      if (rowIndex === 0)
        for (const cell of cells) {
          const width = cell.getAttribute("colwidth");
          const span = Number(cell.getAttribute("colspan") ?? 1) || 1;
          columnWidths.push(
            ...(Array.isArray(width) ? width : new Array(span).fill(undefined)).map((w) =>
              typeof w === "number" ? w : undefined,
            ),
          );
        }
      rows.push({
        cells: cells.map((cell) => ({
          type: "tableCell",
          content: readCell(cell),
          props: { ...cell.getAttributes() },
        })),
      });
    });
  let headerRows = 0;
  for (const row of headers) if (row.length && row.every(Boolean)) headerRows++;
  let headerCols = 0;
  for (let i = 0; i < (headers[0]?.length ?? 0); i++)
    if (headers.every((row) => row[i])) headerCols++;
  return {
    type: "tableContent",
    columnWidths,
    ...(headerRows ? { headerRows } : {}),
    ...(headerCols ? { headerCols } : {}),
    rows,
  };
}

function readContainer(container: Element): any[] {
  const kids = elements(container);
  const content = kids.find((kid) => kid.nodeName !== GROUP);
  const group = kids.find((kid) => kid.nodeName === GROUP);
  const children = group ? readGroup(group) : [];
  if (!content) return children;
  const { id, ...legacy } = container.getAttributes();
  const props: Attrs = { ...legacy };
  for (const [key, value] of Object.entries(content.getAttributes()))
    if (value !== undefined && value !== null) props[key] = value;
  const type = content.nodeName;
  const spec = schema.blocks[type];
  const kind = spec?.content ?? (content.length ? "inline" : "none");
  return [
    {
      id,
      type,
      props,
      content:
        kind === "table" ? readTable(content) : kind === "inline" ? readInline(content) : undefined,
      children,
    },
  ];
}

function readColumnList(list: Element): any {
  return {
    id: list.getAttribute("id"),
    type: COLUMN_LIST,
    props: {},
    children: elements(list)
      .filter((column) => column.nodeName === COLUMN)
      .map((column) => ({
        id: column.getAttribute("id"),
        type: COLUMN,
        props: { width: column.getAttribute("width") },
        children: elements(column).flatMap(readNode),
      })),
  };
}

function readNode(node: Element): any[] {
  if (node.nodeName === CONTAINER) return readContainer(node);
  if (node.nodeName === COLUMN_LIST) return [readColumnList(node)];
  if (node.nodeName === GROUP) return readGroup(node);
  return [];
}

function readGroup(group: Element): any[] {
  return elements(group).flatMap(readNode);
}

export function yDocToBlocks(doc: Y.Doc, fragmentName = "document"): BlockJson[] {
  return normaliseBlocks(elements(doc.getXmlFragment(fragmentName)).flatMap(readNode), schema);
}

export const normaliseSnapshot = (blocks: unknown): BlockJson[] => normaliseBlocks(blocks, schema);

const markAttributes = (styles: Styles, href: string | null): Attrs | undefined => {
  const attributes: Attrs = {};
  for (const [name, value] of Object.entries(styles))
    attributes[name] = value === true ? {} : { stringValue: value };
  if (href) attributes.link = { href, ...LINK_ATTRS };
  return Object.keys(attributes).length ? attributes : undefined;
};

const setAttributes = (element: Element, props: Attrs, spec: PropSchema) => {
  for (const name of Object.keys(spec)) {
    const value = props[name];
    if (value !== null) element.setAttribute(name, value);
  }
};

function writeInline(parent: Element, content: InlineNode[], code: boolean): void {
  const nodes: (Y.XmlText | Element)[] = [];
  let delta: { insert: string; attributes?: Attrs }[] = [];
  const flush = () => {
    if (!delta.length) return;
    const text = new Y.XmlText();
    text.applyDelta(delta);
    nodes.push(text);
    delta = [];
  };
  const pushText = (value: string, styles: Styles, href: string | null) => {
    const attributes = markAttributes(styles, href);
    const parts = code ? [value] : value.split(/(\n)/);
    for (const part of parts) {
      if (!part) continue;
      if (part === "\n" && !code) {
        flush();
        nodes.push(new Y.XmlElement(HARD_BREAK));
      } else delta.push(attributes ? { insert: part, attributes } : { insert: part });
    }
  };
  for (const node of content) {
    if (node.type === "text") pushText((node as any).text, (node as any).styles, null);
    else if (node.type === "link")
      for (const child of (node as any).content)
        pushText(child.text, child.styles, (node as any).href);
    else {
      flush();
      const element: Element = new Y.XmlElement(node.type);
      setAttributes(element, (node as any).props, schema.inline[node.type]?.props ?? {});
      nodes.push(element);
    }
  }
  flush();
  if (nodes.length) parent.insert(0, nodes);
}

function writeTable(table: Element, content: TableContentJson): void {
  const headerRows = content.headerRows ?? 0;
  const headerCols = content.headerCols ?? 0;
  const widths = content.columnWidths ?? [];
  const occupied: boolean[][] = [];
  const rows = content.rows.map((row, rowIndex) => {
    const rowElement: Element = new Y.XmlElement(TABLE_ROW);
    let column = 0;
    const cells = row.cells.map((cell, cellIndex) => {
      while (occupied[rowIndex]?.[column]) column++;
      const { colspan, rowspan } = cell.props;
      for (let r = 0; r < rowspan; r++)
        for (let c = 0; c < colspan; c++) {
          occupied[rowIndex + r] ??= [];
          occupied[rowIndex + r]![column + c] = true;
        }
      const colwidth =
        colspan > 1
          ? Array.from({ length: colspan }, (_, i) => widths[column + i] ?? undefined)
          : widths[column]
            ? [widths[column]]
            : null;
      column += colspan;
      const header = rowIndex < headerRows || cellIndex < headerCols;
      const element: Element = new Y.XmlElement(header ? TABLE_HEADER : TABLE_CELL);
      setAttributes(element, cell.props, TABLE_CELL_PROPS);
      if (colwidth) element.setAttribute("colwidth", colwidth);
      const paragraph: Element = new Y.XmlElement(TABLE_PARAGRAPH);
      writeInline(paragraph, cell.content, false);
      element.insert(0, [paragraph]);
      return element;
    });
    rowElement.insert(0, cells);
    return rowElement;
  });
  table.insert(0, rows);
}

function writeContainer(block: BlockJson): Element {
  const spec = schema.blocks[block.type]!;
  const container: Element = new Y.XmlElement(CONTAINER);
  container.setAttribute("id", block.id);
  const content: Element = new Y.XmlElement(block.type);
  setAttributes(content, block.props, spec.props);
  if (spec.content === "table") writeTable(content, block.content);
  else if (spec.content === "inline") writeInline(content, block.content, !!spec.code);
  const children: Element[] = [content];
  if (block.children.length) {
    const group: Element = new Y.XmlElement(GROUP);
    group.insert(0, block.children.map(writeNode));
    children.push(group);
  }
  container.insert(0, children);
  return container;
}

function writeNode(block: BlockJson): Element {
  if (block.type !== COLUMN_LIST) return writeContainer(block);
  const list: Element = new Y.XmlElement(COLUMN_LIST);
  list.setAttribute("id", block.id);
  list.insert(
    0,
    block.children.map((column) => {
      const element: Element = new Y.XmlElement(COLUMN);
      element.setAttribute("id", column.id);
      setAttributes(element, column.props, schema.blocks.column!.props);
      element.insert(0, column.children.map(writeNode));
      return element;
    }),
  );
  return list;
}

const emptyParagraph = (): BlockJson => normaliseBlocks([{ type: "paragraph" }], schema)[0]!;

function writeGroup(blocks: BlockJson[]): Element {
  const group: Element = new Y.XmlElement(GROUP);
  group.insert(0, (blocks.length ? blocks : [emptyParagraph()]).map(writeNode));
  return group;
}

export function blocksToYDoc(blocks: unknown, fragmentName = "document"): Y.Doc {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(fragmentName);
  const list = normaliseBlocks(blocks, schema);
  doc.transact(() => {
    fragment.insert(0, [writeGroup(list)]);
  });
  return doc;
}

const retype = (spec: PropSchema, element: Element): boolean => {
  let changed = false;
  for (const [name, prop] of Object.entries(spec)) {
    const value = element.getAttribute(name);
    if (value === undefined || value === null) continue;
    const coerced = coerceType(prop.type, value);
    if (coerced !== undefined && coerced !== value) {
      element.setAttribute(name, coerced);
      changed = true;
    }
  }
  return changed;
};

function repairText(text: Y.XmlText, manifest: BlockSchemaManifest): boolean {
  const fixes: [number, number, Attrs][] = [];
  let index = 0;
  for (const op of text.toDelta() as { insert: unknown; attributes?: Attrs }[]) {
    const length = typeof op.insert === "string" ? op.insert.length : 1;
    const patch: Attrs = {};
    for (const [attribute, value] of Object.entries(op.attributes ?? {})) {
      const name = markName(attribute);
      if (name === "link") {
        if (!isRecord(value)) patch[attribute] = typeof value === "string" ? { href: value } : null;
        continue;
      }
      if (EDITOR_MARKS.has(name)) continue;
      const type = manifest.styles[name];
      if (!type) patch[attribute] = null;
      else if (type === "boolean" && !isRecord(value))
        patch[attribute] = value === false || value === "false" ? null : {};
      else if (type === "string" && !(isRecord(value) && typeof value.stringValue === "string"))
        patch[attribute] = typeof value === "string" && value ? { stringValue: value } : null;
    }
    if (Object.keys(patch).length) fixes.push([index, length, patch]);
    index += length;
  }
  for (const [start, length, patch] of fixes) text.format(start, length, patch);
  return fixes.length > 0;
}

function repairElement(element: Element, manifest: BlockSchemaManifest): boolean {
  let changed = false;
  if (element.nodeName === CONTAINER) {
    const content = elements(element).find((kid) => kid.nodeName !== GROUP);
    const props = content ? manifest.blocks[content.nodeName]?.props : undefined;
    for (const name of COLOUR_PROPS) {
      const value = element.getAttribute(name);
      if (value === undefined) continue;
      const current = content?.getAttribute(name);
      if (
        content &&
        props?.[name] &&
        value !== "default" &&
        (current === undefined || current === "default")
      )
        content.setAttribute(name, value);
      element.removeAttribute(name);
      changed = true;
    }
  } else if (element.nodeName === TABLE_CELL || element.nodeName === TABLE_HEADER) {
    changed = retype(TABLE_CELL_PROPS, element) || changed;
  } else {
    const spec =
      manifest.blocks[element.nodeName]?.props ?? manifest.inline[element.nodeName]?.props;
    if (spec) changed = retype(spec, element) || changed;
  }
  for (const child of element.toArray()) {
    if (child instanceof Y.XmlText) changed = repairText(child, manifest) || changed;
    else if (child instanceof Y.XmlElement)
      changed = repairElement(child as Element, manifest) || changed;
  }
  return changed;
}

function mergeRootGroups(fragment: Y.XmlFragment): boolean {
  const roots = elements(fragment);
  if (roots.length <= 1 && (roots.length === 0 || roots[0]!.nodeName === GROUP)) return false;
  const visible = (root: Element) =>
    normaliseBlocks(readNode(root), schema).filter((block) => !isBlankBlock(block));
  const scored = roots.map((root) => ({ root, blocks: visible(root) }));
  const groups = scored.filter((entry) => entry.root.nodeName === GROUP);
  let keeper = groups.reduce<(typeof scored)[number] | null>(
    (best, entry) => (!best || entry.blocks.length > best.blocks.length ? entry : best),
    null,
  );
  if (!keeper) {
    const group: Element = new Y.XmlElement(GROUP);
    fragment.insert(fragment.length, [group]);
    keeper = { root: group, blocks: [] };
  }
  const keeperIndex = roots.indexOf(keeper.root);
  let head = 0;
  for (const [index, entry] of scored.entries()) {
    if (entry === keeper || !entry.blocks.length) continue;
    const nodes = entry.blocks.map(writeNode);
    if (keeperIndex !== -1 && index < keeperIndex) {
      keeper.root.insert(head, nodes);
      head += nodes.length;
    } else keeper.root.insert(keeper.root.length, nodes);
  }
  for (let index = roots.length - 1; index >= 0; index--)
    if (roots[index] !== keeper.root) fragment.delete(index, 1);
  const blank = (node: Y.XmlElement) =>
    normaliseBlocks(readNode(node as Element), schema).every(isBlankBlock);
  while (keeper.root.length > 1 && blank(keeper.root.get(0) as Y.XmlElement))
    keeper.root.delete(0, 1);
  if (!keeper.root.length) keeper.root.insert(0, [writeNode(emptyParagraph())]);
  return true;
}

export function repairYDoc(doc: Y.Doc, fragmentName = "document"): boolean {
  const fragment = doc.getXmlFragment(fragmentName);
  let changed = false;
  doc.transact(() => {
    changed = mergeRootGroups(fragment);
    for (const root of elements(fragment))
      changed = repairElement(root, EASEL_BLOCK_SCHEMA) || changed;
  });
  return changed;
}

/** A Grafana block's title, so a page is findable by its charts. Its config is JSON. */
function grafanaTitle(config: unknown): string {
  try {
    const title = JSON.parse(String(config || "{}"))?.title;
    return typeof title === "string" ? title : "";
  } catch {
    return "";
  }
}

export function blocksToPlainText(blocks: BlockJson[]): string {
  const parts: string[] = [];
  const walkInline = (content: any) => {
    if (!content) return;
    if (typeof content === "string") return parts.push(content);
    if (Array.isArray(content)) return content.forEach(walkInline);
    if (content.type === "text") return parts.push(content.text ?? "");
    if (content.type === "link") return walkInline(content.content);
    if (content.type === "tableContent")
      return (content.rows ?? []).forEach((r: any) => (r.cells ?? []).forEach(walkInline));
    if (content.type === "tableCell") return walkInline(content.content);
    if (content.props?.latex) return parts.push(content.props.latex);
    if (content.props?.label) return parts.push(String(content.props.label));
    if (content.content) return walkInline(content.content);
  };
  const walk = (list: BlockJson[]) => {
    for (const block of list ?? []) {
      walkInline(block.content);
      if (block.props?.caption) parts.push(String(block.props.caption));
      if (block.props?.title) parts.push(String(block.props.title));
      if (block.props?.name) parts.push(String(block.props.name));
      if (block.props?.latex) parts.push(String(block.props.latex));
      if (block.props?.url) parts.push(String(block.props.url));
      if (block.type === "grafana") parts.push(grafanaTitle(block.props?.config));
      if (block.children?.length) walk(block.children);
      parts.push("\n");
    }
  };
  walk(blocks);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export type BlockIndexEntry = {
  blockId: string;
  blockType: string;
  refPageId?: string;
  refDatabaseId?: string;
  refViewId?: string;
  refFileId?: string;
};

const INDEXED_BLOCKS = new Set([
  "childPage",
  "linkToPage",
  "pageEmbed",
  "childDatabase",
  "linkedDatabase",
  "chart",
  "syncedBlock",
  "linkedBase",
  "aiBlock",
  "agentEmbed",
]);

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

export function extractBlockIndex(
  blocks: BlockJson[],
  reminders?: ReminderRow[],
): BlockIndexEntry[] {
  const out: BlockIndexEntry[] = [];
  const seen = new Set<string>();
  const add = (entry: BlockIndexEntry) => {
    if (seen.has(entry.blockId)) return;
    seen.add(entry.blockId);
    out.push(entry);
  };
  const walkInline = (content: any, blockId: string, remind: boolean) => {
    if (!content) return;
    if (Array.isArray(content)) return content.forEach((node) => walkInline(node, blockId, remind));
    if (content.type === "tableContent")
      return (content.rows ?? []).forEach((row: any) =>
        (row?.cells ?? []).forEach((cell: any) =>
          walkInline(Array.isArray(cell) ? cell : cell?.content, blockId, remind),
        ),
      );
    if (content.type === "mention" && content.props?.kind === "page" && text(content.props?.id))
      return add({
        blockId: `${blockId}:${content.props.id}`,
        blockType: "mention",
        refPageId: content.props.id,
      });
    if (reminders && content.type === "mention" && content.props?.kind === "date")
      return remind ? collectReminder(reminders, blockId, content.props) : undefined;
    if (content.content) walkInline(content.content, blockId, remind);
  };
  const walk = (list: BlockJson[]) => {
    for (const block of list ?? []) {
      const entry: BlockIndexEntry = { blockId: block.id, blockType: block.type };
      // A base is a page, so a linked base view refers to it like a page embed does. Its
      // `viewId` is a view inside the base, not a database view, and is not indexed as one.
      const linkedBase = block.type === "linkedBase";
      const pageId =
        text(block.props?.sourcePageId) ??
        text(block.props?.pageId) ??
        (linkedBase ? text(block.props?.baseId) : undefined);
      const fileId = text(block.props?.url) ? FILE_URL.exec(block.props.url)?.[1] : undefined;
      if (pageId) entry.refPageId = pageId;
      if (text(block.props?.databaseId)) entry.refDatabaseId = block.props.databaseId;
      if (!linkedBase && text(block.props?.viewId)) entry.refViewId = block.props.viewId;
      if (fileId) entry.refFileId = fileId;
      if (
        pageId ||
        entry.refDatabaseId ||
        entry.refViewId ||
        fileId ||
        INDEXED_BLOCKS.has(block.type)
      )
        add(entry);
      // A ticked to-do is done, so its own reminders stop (their rows are dropped on save).
      // Unticking brings the same mention key back, and the send dedupe stops a second send.
      const done =
        block.type === "checkListItem" &&
        (block.props?.checked === true || block.props?.checked === "true");
      walkInline(block.content, block.id, !done);
      if (block.children?.length) walk(block.children);
    }
  };
  walk(blocks);
  return out;
}

export function fileIdsInUpdate(update: Uint8Array): string[] {
  const found = new Set<string>();
  const scan = (value: unknown): void => {
    if (typeof value === "string") {
      if (isId(value)) found.add(value);
      for (const id of fileIdsInText(value)) found.add(id);
    } else if (value && typeof value === "object") for (const v of Object.values(value)) scan(v);
  };
  for (const struct of Y.decodeUpdate(update).structs) {
    if (!(struct instanceof Y.Item)) continue;
    const content = struct.content;
    if (content instanceof Y.ContentString) scan(content.str);
    else if (content instanceof Y.ContentAny || content instanceof Y.ContentJSON) scan(content.arr);
    else if (content instanceof Y.ContentFormat) scan(content.value);
    else if (content instanceof Y.ContentEmbed) scan(content.embed);
  }
  return [...found];
}
