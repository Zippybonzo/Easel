import * as Y from "yjs";

export type BlockJson = {
  id: string;
  type: string;
  props: Record<string, any>;
  content?: any;
  children: BlockJson[];
};

const CONTAINER = "blockContainer";
const GROUP = "blockGroup";
const COLUMN_LIST = "columnList";
const COLUMN = "column";
const TABLE_ROW = "tableRow";
const TABLE_CELL = "tableCell";
const TABLE_HEADER = "tableHeader";
const TABLE_PARAGRAPH = "tableParagraph";

const NO_CONTENT = new Set([
  "image",
  "video",
  "audio",
  "file",
  "pageBreak",
  "divider",
  "embed",
  "bookmark",
  "childPage",
  "linkToPage",
  "pageEmbed",
  "breadcrumb",
  "tableOfContents",
  "equation",
  "syncedBlock",
  "button",
  "childDatabase",
  "linkedDatabase",
  "chart",
  "formEmbed",
]);

const newId = () => crypto.randomUUID();

const parseAttr = (value: unknown): any => {
  if (typeof value !== "string") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  if (value !== "" && !Number.isNaN(Number(value)) && /^-?\d+(\.\d+)?$/.test(value))
    return Number(value);
  if (
    (value.startsWith("{") && value.endsWith("}")) ||
    (value.startsWith("[") && value.endsWith("]"))
  ) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
};

const serialiseAttr = (value: unknown): string =>
  typeof value === "string"
    ? value
    : typeof value === "object" && value !== null
      ? JSON.stringify(value)
      : String(value);

function inlineElementToNode(el: Y.XmlElement): any {
  const props: Record<string, any> = {};
  for (const [k, v] of Object.entries(el.getAttributes() ?? {})) props[k] = parseAttr(v);
  return { type: el.nodeName, props };
}

function deltaToInline(text: Y.XmlText): any[] {
  const out: any[] = [];
  for (const op of text.toDelta() as any[]) {
    if (typeof op.insert === "string") {
      const attrs = (op.attributes ?? {}) as Record<string, any>;
      const styles: Record<string, any> = {};
      let href: string | null = null;
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "link") href = typeof v === "object" ? v.href : String(v);
        else if (v !== false && v !== null && v !== undefined) styles[k] = v === true ? true : v;
      }
      const node = { type: "text", text: op.insert, styles };
      if (href) {
        const last = out[out.length - 1];
        if (last?.type === "link" && last.href === href) last.content.push(node);
        else out.push({ type: "link", href, content: [node] });
      } else out.push(node);
    } else if (op.insert instanceof Y.XmlElement || op.insert instanceof Y.XmlHook) {
      out.push(inlineElementToNode(op.insert as Y.XmlElement));
    }
  }
  return out;
}

// y-prosemirror stores inline nodes (mention, inlineEquation, ...) as XmlElement
// siblings of the text runs, not as embeds inside a single XmlText. Mirror that
// shape here so documents written server-side round-trip through the editor.
function inlineToNodes(content: any[] | undefined): (Y.XmlText | Y.XmlElement)[] {
  const out: (Y.XmlText | Y.XmlElement)[] = [];
  let delta: { insert: string; attributes?: Record<string, any> }[] = [];

  const flush = () => {
    const ops = delta.filter((d) => d.insert !== "");
    delta = [];
    if (!ops.length) return;
    const text = new Y.XmlText();
    text.applyDelta(ops as any);
    out.push(text);
  };

  const push = (node: any, extra: Record<string, any> = {}) => {
    if (!node) return;
    if (typeof node === "string") {
      delta.push({ insert: node, attributes: Object.keys(extra).length ? extra : undefined });
      return;
    }
    if (node.type === "text") {
      delta.push({
        insert: node.text ?? "",
        attributes: { ...(node.styles ?? {}), ...extra },
      });
      return;
    }
    if (node.type === "link") {
      for (const child of node.content ?? []) push(child, { ...extra, link: { href: node.href } });
      return;
    }
    flush();
    const el = new Y.XmlElement(node.type);
    for (const [k, v] of Object.entries(node.props ?? {})) el.setAttribute(k, serialiseAttr(v));
    out.push(el);
  };

  for (const node of content ?? []) push(node);
  flush();
  return out;
}

function elementChildren(el: Y.XmlElement | Y.XmlFragment): (Y.XmlElement | Y.XmlText)[] {
  const out: (Y.XmlElement | Y.XmlText)[] = [];
  for (let i = 0; i < el.length; i++) {
    const child = el.get(i);
    if (child instanceof Y.XmlElement || child instanceof Y.XmlText) out.push(child);
  }
  return out;
}

function collectInline(el: Y.XmlElement): any[] {
  const out: any[] = [];
  for (const child of elementChildren(el)) {
    if (child instanceof Y.XmlText) out.push(...deltaToInline(child));
    else if (child.nodeName === TABLE_PARAGRAPH) out.push(...collectInline(child));
    else out.push(inlineElementToNode(child));
  }
  return out;
}

function containerToBlock(container: Y.XmlElement): BlockJson | null {
  const attrs = container.getAttributes() ?? {};
  const props: Record<string, any> = {};
  for (const [k, v] of Object.entries(attrs)) if (k !== "id") props[k] = parseAttr(v);

  const kids = elementChildren(container);
  const contentEl = kids.find(
    (k): k is Y.XmlElement => k instanceof Y.XmlElement && k.nodeName !== GROUP,
  );
  const groupEl = kids.find(
    (k): k is Y.XmlElement => k instanceof Y.XmlElement && k.nodeName === GROUP,
  );
  if (!contentEl) return null;

  const contentAttrs = contentEl.getAttributes() ?? {};
  for (const [k, v] of Object.entries(contentAttrs)) props[k] = parseAttr(v);

  const type = contentEl.nodeName;
  const content =
    type === "table"
      ? { type: "tableContent", rows: tableToRows(contentEl) }
      : NO_CONTENT.has(type)
        ? undefined
        : collectInline(contentEl);

  return {
    id: (attrs.id as string) ?? newId(),
    type,
    props,
    content,
    children: groupEl ? groupToBlocks(groupEl) : [],
  };
}

function tableToRows(tableEl: Y.XmlElement): any[] {
  const rows: any[] = [];
  for (const row of elementChildren(tableEl)) {
    if (!(row instanceof Y.XmlElement) || row.nodeName !== TABLE_ROW) continue;
    const cells: any[] = [];
    for (const cell of elementChildren(row)) {
      if (!(cell instanceof Y.XmlElement)) continue;
      if (cell.nodeName !== TABLE_CELL && cell.nodeName !== TABLE_HEADER) continue;
      cells.push(collectInline(cell));
    }
    rows.push({ cells });
  }
  return rows;
}

function nodeToBlock(node: Y.XmlElement): BlockJson | null {
  if (node.nodeName === CONTAINER) return containerToBlock(node);
  if (node.nodeName === COLUMN_LIST) return columnListToBlock(node);
  return null;
}

function columnListToBlock(node: Y.XmlElement): BlockJson {
  return {
    id: (node.getAttribute("id") as string) ?? newId(),
    type: COLUMN_LIST,
    props: {},
    children: elementChildren(node)
      .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement && c.nodeName === COLUMN)
      .map((col) => ({
        id: (col.getAttribute("id") as string) ?? newId(),
        type: COLUMN,
        props: { width: parseAttr(col.getAttribute("width") ?? 1) },
        children: elementChildren(col)
          .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement)
          .map(nodeToBlock)
          .filter((b): b is BlockJson => b !== null),
      })),
  };
}

function groupToBlocks(group: Y.XmlElement): BlockJson[] {
  const out: BlockJson[] = [];
  for (const child of elementChildren(group)) {
    if (!(child instanceof Y.XmlElement)) continue;
    const block = nodeToBlock(child);
    if (block) out.push(block);
  }
  return out;
}

export function yDocToBlocks(doc: Y.Doc, fragmentName = "document"): BlockJson[] {
  const fragment = doc.getXmlFragment(fragmentName);
  const out: BlockJson[] = [];
  for (const child of elementChildren(fragment)) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === GROUP) out.push(...groupToBlocks(child));
    else {
      const block = nodeToBlock(child);
      if (block) out.push(block);
    }
  }
  return out;
}

const emptyParagraph = (): BlockJson => ({
  id: newId(),
  type: "paragraph",
  props: {},
  content: [],
  children: [],
});

function tableCellElement(cell: any): Y.XmlElement {
  const cellEl = new Y.XmlElement(TABLE_CELL);
  const paragraph = new Y.XmlElement(TABLE_PARAGRAPH);
  const nodes = inlineToNodes(Array.isArray(cell) ? cell : (cell?.content ?? []));
  if (nodes.length) paragraph.insert(0, nodes as any);
  cellEl.insert(0, [paragraph]);
  return cellEl;
}

function tableRowElements(content: any): Y.XmlElement[] {
  const rows: Y.XmlElement[] = [];
  for (const row of content?.rows ?? []) {
    const rowEl = new Y.XmlElement(TABLE_ROW);
    const cells = (row?.cells ?? []).map(tableCellElement);
    rowEl.insert(0, cells.length ? cells : [tableCellElement([])]);
    rows.push(rowEl);
  }
  return rows;
}

function blockToContainer(block: BlockJson): Y.XmlElement {
  const container = new Y.XmlElement(CONTAINER);
  container.setAttribute("id", block.id ?? newId());
  if (block.props?.backgroundColor)
    container.setAttribute("backgroundColor", serialiseAttr(block.props.backgroundColor));
  if (block.props?.textColor)
    container.setAttribute("textColor", serialiseAttr(block.props.textColor));

  const type = block.type || "paragraph";
  const content = new Y.XmlElement(type);
  for (const [k, v] of Object.entries(block.props ?? {})) {
    if (k === "backgroundColor" || k === "textColor") continue;
    content.setAttribute(k, serialiseAttr(v));
  }

  if (type === "table") {
    const rows = tableRowElements(block.content);
    content.insert(0, rows.length ? rows : [tableRowElements({ rows: [{ cells: [[]] }] })[0]!]);
  } else if (!NO_CONTENT.has(type)) {
    const nodes = inlineToNodes(Array.isArray(block.content) ? block.content : []);
    if (nodes.length) content.insert(0, nodes as any);
  }

  const children: Y.XmlElement[] = [content];
  if (block.children?.length) {
    const group = new Y.XmlElement(GROUP);
    group.insert(0, block.children.map(blockToNode));
    children.push(group);
  }
  container.insert(0, children);
  return container;
}

function columnElement(column: BlockJson | undefined): Y.XmlElement {
  const el = new Y.XmlElement(COLUMN);
  el.setAttribute("id", column?.id ?? newId());
  el.setAttribute("width", serialiseAttr(column?.props?.width ?? 1));
  const kids = (column?.children ?? []).map(blockToContainer);
  el.insert(0, kids.length ? kids : [blockToContainer(emptyParagraph())]);
  return el;
}

function blockToNode(block: BlockJson): Y.XmlElement {
  if (block.type !== COLUMN_LIST) return blockToContainer(block);
  const list = new Y.XmlElement(COLUMN_LIST);
  list.setAttribute("id", block.id ?? newId());
  const columns = (block.children ?? []).map((col) => columnElement(col));
  while (columns.length < 2) columns.push(columnElement(undefined));
  list.insert(0, columns);
  return list;
}

export function blocksToYDoc(blocks: BlockJson[], fragmentName = "document"): Y.Doc {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(fragmentName);
  const list = (blocks ?? []).filter(
    (block): block is BlockJson => !!block && typeof block.type === "string",
  );
  doc.transact(() => {
    const group = new Y.XmlElement(GROUP);
    group.insert(0, (list.length ? list : [emptyParagraph()]).map(blockToNode));
    fragment.insert(0, [group]);
  });
  return doc;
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
    if (content.props?.latex) return parts.push(content.props.latex);
    if (content.props?.label) return parts.push(String(content.props.label));
    if (content.content) return walkInline(content.content);
  };
  const walk = (list: BlockJson[]) => {
    for (const block of list ?? []) {
      walkInline(block.content);
      if (block.props?.caption) parts.push(String(block.props.caption));
      if (block.props?.title) parts.push(String(block.props.title));
      if (block.props?.url) parts.push(String(block.props.url));
      if (block.children?.length) walk(block.children);
      parts.push("\n");
    }
  };
  walk(blocks);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function extractBlockIndex(blocks: BlockJson[]): {
  pageId?: string;
  blockId: string;
  blockType: string;
  refPageId?: string | null;
  refDatabaseId?: string | null;
  refViewId?: string | null;
  refFileId?: string | null;
}[] {
  const out: any[] = [];
  const walkInline = (content: any, blockId: string, blockType: string) => {
    if (!content) return;
    if (Array.isArray(content)) return content.forEach((c) => walkInline(c, blockId, blockType));
    if (content.type === "mention" && content.props?.kind === "page" && content.props?.id)
      out.push({ blockId, blockType: "mention", refPageId: content.props.id });
    if (content.content) walkInline(content.content, blockId, blockType);
  };
  const walk = (list: BlockJson[]) => {
    for (const block of list ?? []) {
      const entry: any = { blockId: block.id, blockType: block.type };
      if (block.props?.pageId) entry.refPageId = block.props.pageId;
      if (block.props?.databaseId) entry.refDatabaseId = block.props.databaseId;
      if (block.props?.viewId) entry.refViewId = block.props.viewId;
      if (block.props?.fileId) entry.refFileId = block.props.fileId;
      if (block.props?.sourcePageId) entry.refPageId = block.props.sourcePageId;
      if (
        entry.refPageId ||
        entry.refDatabaseId ||
        entry.refViewId ||
        entry.refFileId ||
        [
          "childPage",
          "linkToPage",
          "childDatabase",
          "linkedDatabase",
          "chart",
          "syncedBlock",
        ].includes(block.type)
      )
        out.push(entry);
      walkInline(block.content, block.id, block.type);
      if (block.children?.length) walk(block.children);
    }
  };
  walk(blocks);
  return out;
}
