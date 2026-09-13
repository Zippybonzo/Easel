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
      const el = op.insert as Y.XmlElement;
      const props: Record<string, any> = {};
      for (const [k, v] of Object.entries(el.getAttributes() ?? {})) props[k] = parseAttr(v);
      out.push({ type: el.nodeName, props });
    }
  }
  return out;
}

function inlineToDelta(
  content: any[] | undefined,
): { insert: any; attributes?: Record<string, any> }[] {
  const delta: { insert: any; attributes?: Record<string, any> }[] = [];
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
    const el = new Y.XmlElement(node.type);
    for (const [k, v] of Object.entries(node.props ?? {})) el.setAttribute(k, serialiseAttr(v));
    delta.push({ insert: el });
  };
  for (const node of content ?? []) push(node);
  return delta.filter((d) => d.insert !== "");
}

function elementChildren(el: Y.XmlElement | Y.XmlFragment): (Y.XmlElement | Y.XmlText)[] {
  const out: (Y.XmlElement | Y.XmlText)[] = [];
  for (let i = 0; i < el.length; i++) {
    const child = el.get(i);
    if (child instanceof Y.XmlElement || child instanceof Y.XmlText) out.push(child);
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

  const textNodes = elementChildren(contentEl).filter(
    (k): k is Y.XmlText => k instanceof Y.XmlText,
  );
  const inline = textNodes.length
    ? textNodes.flatMap(deltaToInline)
    : contentEl instanceof Y.XmlElement && contentEl.length === 0
      ? []
      : [];

  const tableRows =
    contentEl.nodeName === "table"
      ? { type: "tableContent", rows: tableToRows(contentEl) }
      : undefined;

  return {
    id: (attrs.id as string) ?? crypto.randomUUID(),
    type: contentEl.nodeName,
    props,
    content: tableRows ?? inline,
    children: groupEl ? groupToBlocks(groupEl) : [],
  };
}

function tableToRows(tableEl: Y.XmlElement): any[] {
  const rows: any[] = [];
  for (const row of elementChildren(tableEl)) {
    if (!(row instanceof Y.XmlElement)) continue;
    const cells: any[] = [];
    for (const cell of elementChildren(row)) {
      if (!(cell instanceof Y.XmlElement)) continue;
      const texts = elementChildren(cell).filter((c): c is Y.XmlText => c instanceof Y.XmlText);
      const nested = elementChildren(cell).filter(
        (c): c is Y.XmlElement => c instanceof Y.XmlElement,
      );
      const content = texts.length
        ? texts.flatMap(deltaToInline)
        : nested.flatMap((n) =>
            elementChildren(n)
              .filter((c): c is Y.XmlText => c instanceof Y.XmlText)
              .flatMap(deltaToInline),
          );
      cells.push(content);
    }
    rows.push({ cells });
  }
  return rows;
}

function groupToBlocks(group: Y.XmlElement): BlockJson[] {
  const out: BlockJson[] = [];
  for (const child of elementChildren(group)) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === CONTAINER) {
      const block = containerToBlock(child);
      if (block) out.push(block);
    } else if (child.nodeName === COLUMN_LIST) {
      out.push({
        id: (child.getAttribute("id") as string) ?? crypto.randomUUID(),
        type: COLUMN_LIST,
        props: {},
        children: elementChildren(child)
          .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement)
          .map((col) => ({
            id: (col.getAttribute("id") as string) ?? crypto.randomUUID(),
            type: COLUMN,
            props: { width: parseAttr(col.getAttribute("width") ?? 1) },
            children: groupToBlocks(col),
          })),
      });
    }
  }
  return out;
}

export function yDocToBlocks(doc: Y.Doc, fragmentName = "document"): BlockJson[] {
  const fragment = doc.getXmlFragment(fragmentName);
  const out: BlockJson[] = [];
  for (const child of elementChildren(fragment)) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === CONTAINER) {
      const block = containerToBlock(child);
      if (block) out.push(block);
    } else if (child.nodeName === GROUP) {
      out.push(...groupToBlocks(child));
    } else if (child.nodeName === COLUMN_LIST) {
      out.push(...groupToBlocks(new Y.XmlElement(GROUP)));
    }
  }
  return out;
}

function blockToContainer(block: BlockJson): Y.XmlElement {
  const container = new Y.XmlElement(CONTAINER);
  container.setAttribute("id", block.id ?? crypto.randomUUID());
  if (block.props?.backgroundColor)
    container.setAttribute("backgroundColor", serialiseAttr(block.props.backgroundColor));
  if (block.props?.textColor)
    container.setAttribute("textColor", serialiseAttr(block.props.textColor));

  const content = new Y.XmlElement(block.type || "paragraph");
  for (const [k, v] of Object.entries(block.props ?? {})) {
    if (["backgroundColor", "textColor"].includes(k)) continue;
    content.setAttribute(k, serialiseAttr(v));
  }

  if (Array.isArray(block.content)) {
    const text = new Y.XmlText();
    const delta = inlineToDelta(block.content);
    if (delta.length) text.applyDelta(delta as any);
    content.insert(0, [text]);
  } else if (block.content?.type === "tableContent") {
    const rows: Y.XmlElement[] = [];
    for (const row of block.content.rows ?? []) {
      const rowEl = new Y.XmlElement("tableRow");
      const cells: Y.XmlElement[] = [];
      for (const cell of row.cells ?? []) {
        const cellEl = new Y.XmlElement("tableCell");
        const text = new Y.XmlText();
        const delta = inlineToDelta(Array.isArray(cell) ? cell : (cell?.content ?? []));
        if (delta.length) text.applyDelta(delta as any);
        cellEl.insert(0, [text]);
        cells.push(cellEl);
      }
      if (cells.length) rowEl.insert(0, cells);
      rows.push(rowEl);
    }
    if (rows.length) content.insert(0, rows);
  } else {
    content.insert(0, [new Y.XmlText()]);
  }

  const containerChildren: Y.XmlElement[] = [content];
  if (block.children?.length) {
    const group = new Y.XmlElement(GROUP);
    group.insert(0, block.children.map(blockToContainer));
    containerChildren.push(group);
  }
  container.insert(0, containerChildren);
  return container;
}

export function blocksToYDoc(blocks: BlockJson[], fragmentName = "document"): Y.Doc {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(fragmentName);
  doc.transact(() => {
    fragment.insert(0, (blocks ?? []).map(blockToContainer));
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
