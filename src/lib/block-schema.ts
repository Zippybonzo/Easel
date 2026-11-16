export type PropValue = string | number | boolean;
export type PropType = "string" | "number" | "boolean";

export type PropSpec = {
  type: PropType;
  default?: PropValue;
  values?: readonly PropValue[];
};

export type PropSchema = Record<string, PropSpec>;

export type BlockSpec = {
  content: "inline" | "table" | "none";
  group: "blockContent" | "bnBlock";
  code?: true;
  props: PropSchema;
};

export type InlineSpec = { content: "none" | "styled"; props: PropSchema };

export type StyleType = "boolean" | "string";

export type BlockSchemaManifest = {
  blocks: Record<string, BlockSpec>;
  inline: Record<string, InlineSpec>;
  styles: Record<string, StyleType>;
};

export type Styles = Record<string, true | string>;
export type StyledText = { type: "text"; text: string; styles: Styles };
export type LinkNode = { type: "link"; href: string; content: StyledText[] };
export type CustomInline = {
  type: string;
  props: Record<string, PropValue>;
  content?: InlineNode[];
};
export type InlineNode = StyledText | LinkNode | CustomInline;

export type TableCellJson = {
  type: "tableCell";
  content: InlineNode[];
  props: {
    colspan: number;
    rowspan: number;
    backgroundColor: string;
    textColor: string;
    textAlignment: string;
  };
};

export type TableContentJson = {
  type: "tableContent";
  columnWidths: (number | undefined)[];
  headerRows?: number;
  headerCols?: number;
  rows: { cells: TableCellJson[] }[];
};

export type BlockJson = {
  id: string;
  type: string;
  props: Record<string, any>;
  content?: any;
  children: BlockJson[];
};

type RawPropSpec = { default?: unknown; type?: string; values?: readonly unknown[] };

export type SchemaSource = {
  blockSpecs: Record<
    string,
    {
      config: { content: string; propSchema: Record<string, RawPropSpec> };
      implementation?: { node?: { config?: { group?: string; code?: boolean } } };
    }
  >;
  inlineContentSchema: Record<string, unknown>;
  styleSchema: Record<string, { propSchema: string }>;
};

const describeProps = (raw: Record<string, RawPropSpec>): PropSchema => {
  const out: PropSchema = {};
  for (const [name, spec] of Object.entries(raw ?? {})) {
    const entry: PropSpec = { type: (spec.type ?? typeof spec.default) as PropType };
    if (spec.default !== undefined) entry.default = spec.default as PropValue;
    if (spec.values) entry.values = [...spec.values] as PropValue[];
    out[name] = entry;
  }
  return out;
};

export function describeSchema(schema: SchemaSource): BlockSchemaManifest {
  const blocks: Record<string, BlockSpec> = {};
  for (const [type, spec] of Object.entries(schema.blockSpecs)) {
    const node = spec.implementation?.node?.config;
    const groups = (node?.group ?? "").split(" ");
    blocks[type] = {
      content: spec.config.content as BlockSpec["content"],
      group: groups.includes("blockContent") ? "blockContent" : "bnBlock",
      ...(node?.code ? { code: true as const } : {}),
      props: describeProps(spec.config.propSchema),
    };
  }
  const inline: Record<string, InlineSpec> = {};
  for (const [type, config] of Object.entries(schema.inlineContentSchema)) {
    if (!config || typeof config !== "object") continue;
    const { content, propSchema } = config as {
      content?: string;
      propSchema?: Record<string, RawPropSpec>;
    };
    inline[type] = {
      content: content === "styled" ? "styled" : "none",
      props: describeProps(propSchema ?? {}),
    };
  }
  const styles: Record<string, StyleType> = {};
  for (const [type, config] of Object.entries(schema.styleSchema))
    styles[type] = config.propSchema === "string" ? "string" : "boolean";
  return { blocks, inline, styles };
}

const colour = { type: "string", default: "default" } as const;
const alignment = {
  type: "string",
  default: "left",
  values: ["left", "center", "right", "justify"],
} as const;
const text = (value = ""): PropSpec => ({ type: "string", default: value });
const notionColours = [
  "default",
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
];
/** "agent" names Easel Agent (id "easel") or a custom agent; in a page it can send the agent to work. */
export const MENTION_KINDS = ["user", "page", "date", "link", "agent"] as const;

const defaultProps: PropSchema = {
  backgroundColor: colour,
  textColor: colour,
  textAlignment: alignment,
};
const fileProps: PropSchema = {
  backgroundColor: colour,
  name: text(),
  url: text(),
  caption: text(),
};
const mediaProps: PropSchema = {
  textAlignment: alignment,
  ...fileProps,
  showPreview: { type: "boolean", default: true },
  previewWidth: { type: "number" },
};
const databaseProps: PropSchema = {
  ...defaultProps,
  databaseId: text(),
  viewId: text(),
  title: text(),
};
const pageProps: PropSchema = { ...defaultProps, pageId: text(), title: text() };

const inlineBlock = (props: PropSchema): BlockSpec => ({
  content: "inline",
  group: "blockContent",
  props,
});
const atomBlock = (props: PropSchema): BlockSpec => ({
  content: "none",
  group: "blockContent",
  props,
});

export const EASEL_BLOCK_SCHEMA: BlockSchemaManifest = {
  blocks: {
    audio: atomBlock({ ...fileProps, showPreview: { type: "boolean", default: true } }),
    bulletListItem: inlineBlock(defaultProps),
    checkListItem: inlineBlock({ ...defaultProps, checked: { type: "boolean", default: false } }),
    codeBlock: {
      ...inlineBlock({
        language: text("text"),
        caption: text(),
        wrap: { type: "boolean", default: false },
        view: { type: "string", default: "split", values: ["code", "preview", "split"] },
      }),
      code: true,
    },
    file: atomBlock(fileProps),
    heading: inlineBlock({
      ...defaultProps,
      level: { type: "number", default: 1, values: [1, 2, 3, 4, 5, 6] },
      isToggleable: { type: "boolean", default: false },
    }),
    image: atomBlock(mediaProps),
    numberedListItem: inlineBlock({ ...defaultProps, start: { type: "number" } }),
    paragraph: inlineBlock(defaultProps),
    quote: inlineBlock({ backgroundColor: colour, textColor: colour }),
    table: { content: "table", group: "blockContent", props: { textColor: colour } },
    toggleListItem: inlineBlock(defaultProps),
    video: atomBlock(mediaProps),
    pageBreak: atomBlock({}),
    divider: atomBlock(defaultProps),
    callout: inlineBlock({
      ...defaultProps,
      icon: text("💡"),
      iconName: text(),
      iconColor: { type: "string", default: "", values: ["", ...notionColours] },
      color: { type: "string", default: "gray", values: notionColours },
    }),
    toggleHeading: inlineBlock({
      ...defaultProps,
      level: { type: "number", default: 1, values: [1, 2, 3] },
      collapsed: { type: "boolean", default: false },
    }),
    childPage: atomBlock(pageProps),
    linkToPage: atomBlock(pageProps),
    pageEmbed: atomBlock(pageProps),
    childDatabase: atomBlock(databaseProps),
    linkedDatabase: atomBlock(databaseProps),
    chart: atomBlock(databaseProps),
    linkedBase: atomBlock({
      ...defaultProps,
      baseId: text(),
      tableId: text(),
      viewId: text(),
      config: text(),
    }),
    embed: atomBlock({
      ...defaultProps,
      url: text(),
      height: { type: "number", default: 420 },
      provider: text(),
      caption: text(),
      previewWidth: { type: "number" },
    }),
    pdf: atomBlock({ ...mediaProps, height: { type: "number", default: 640 } }),
    bookmark: atomBlock({
      ...defaultProps,
      url: text(),
      title: text(),
      description: text(),
      imageUrl: text(),
      favicon: text(),
    }),
    equation: atomBlock({ ...defaultProps, latex: text() }),
    tableOfContents: atomBlock({ ...defaultProps, color: text("default") }),
    breadcrumb: atomBlock(defaultProps),
    syncedBlock: atomBlock({ ...defaultProps, sourceBlockId: text(), sourcePageId: text() }),
    button: atomBlock({
      ...defaultProps,
      label: text("New button"),
      actions: text("[]"),
      style: { type: "string", default: "default", values: ["default", "primary"] },
    }),
    formEmbed: atomBlock({
      ...defaultProps,
      token: text(),
      height: { type: "number", default: 620 },
    }),
    whiteboard: atomBlock({ ...defaultProps, height: { type: "number", default: 480 } }),
    grafana: atomBlock({
      ...defaultProps,
      config: text(),
      height: { type: "number", default: 300 },
    }),
    tabs: atomBlock({
      tabStyle: { type: "string", default: "underline", values: ["underline", "pills"] },
      align: { type: "string", default: "left", values: ["left", "center"] },
      fullWidth: { type: "boolean", default: false },
    }),
    tab: atomBlock({ title: text(), icon: text() }),
    aiBlock: atomBlock({
      ...defaultProps,
      prompt: text(),
      generatedAt: text(),
      generatedBy: text(),
      generatedByName: text(),
    }),
    agentEmbed: atomBlock({ ...defaultProps, agentId: text() }),
    aiImage: atomBlock({
      ...defaultProps,
      prompt: text(),
      model: text(),
      modelName: text(),
      aspectRatio: text("16:9"),
      url: text(),
      name: text(),
      generatedAt: text(),
      generatedBy: text(),
      generatedByName: text(),
    }),
    column: { content: "none", group: "bnBlock", props: { width: { type: "number", default: 1 } } },
    columnList: { content: "none", group: "bnBlock", props: {} },
  },
  inline: {
    mention: {
      content: "none",
      props: {
        kind: { type: "string", default: "user", values: MENTION_KINDS },
        id: text(),
        label: text(),
        date: text(),
        reminder: text(),
        remindUser: text(),
        url: text(),
        /** An agent mention that has been sent: the conversation it started. */
        threadId: text(),
      },
    },
    inlineEquation: { content: "none", props: { latex: text() } },
  },
  styles: {
    bold: "boolean",
    italic: "boolean",
    underline: "boolean",
    strike: "boolean",
    code: "boolean",
    textColor: "string",
    backgroundColor: "string",
    aiPending: "string",
  },
};

export const TABLE_CELL_PROPS: PropSchema = {
  colspan: { type: "number", default: 1 },
  rowspan: { type: "number", default: 1 },
  backgroundColor: colour,
  textColor: colour,
  textAlignment: alignment,
};

const newId = () => crypto.randomUUID();

const isRecord = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function coerceType(type: PropType, value: unknown): PropValue | undefined {
  if (type === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;
    return undefined;
  }
  if (type === "number") {
    const number =
      typeof value === "number"
        ? value
        : typeof value === "string" && value.trim()
          ? Number(value)
          : Number.NaN;
    return Number.isFinite(number) ? number : undefined;
  }
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return undefined;
}

export function coerceProp(spec: PropSpec, value: unknown): PropValue | undefined {
  const coerced = coerceType(spec.type, value);
  if (coerced === undefined) return spec.default;
  if (spec.values && !spec.values.includes(coerced)) return spec.default;
  return coerced;
}

export function normaliseProps(raw: unknown, schema: PropSchema): Record<string, PropValue> {
  const source = isRecord(raw) ? raw : {};
  const out: Record<string, PropValue> = {};
  for (const [name, spec] of Object.entries(schema)) {
    const value = coerceProp(spec, source[name]);
    if (value !== undefined) out[name] = value;
  }
  return out;
}

export function styleValue(type: StyleType, value: unknown): true | string | undefined {
  if (type === "boolean")
    return value === undefined || value === null || value === false || value === "false"
      ? undefined
      : true;
  const text = isRecord(value) ? value.stringValue : value;
  return typeof text === "string" && text ? text : undefined;
}

export function normaliseStyles(raw: unknown, schema: BlockSchemaManifest): Styles {
  const out: Styles = {};
  if (!isRecord(raw)) return out;
  for (const [name, value] of Object.entries(raw)) {
    const type = schema.styles[name];
    if (!type) continue;
    const normalised = styleValue(type, value);
    if (normalised !== undefined) out[name] = normalised;
  }
  return out;
}

export function sameStyles(a: Styles, b: Styles): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]);
}

export function normaliseInline(input: unknown, schema: BlockSchemaManifest): InlineNode[] {
  const out: InlineNode[] = [];

  const lastText = (): StyledText | null => {
    const last = out[out.length - 1];
    if (last?.type === "text") return last as StyledText;
    if (last?.type === "link")
      return (last as LinkNode).content[(last as LinkNode).content.length - 1] ?? null;
    return null;
  };

  const pushText = (text: string, styles: Styles, href: string | null) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (href) {
      if (last?.type === "link" && (last as LinkNode).href === href) {
        const link = last as LinkNode;
        const tail = link.content[link.content.length - 1];
        if (tail && sameStyles(tail.styles, styles)) tail.text += text;
        else link.content.push({ type: "text", text, styles });
      } else out.push({ type: "link", href, content: [{ type: "text", text, styles }] });
      return;
    }
    if (last?.type === "text" && sameStyles((last as StyledText).styles, styles))
      (last as StyledText).text += text;
    else out.push({ type: "text", text, styles });
  };

  const pushBreak = () => {
    const tail = lastText();
    if (tail) tail.text += "\n";
    else out.push({ type: "text", text: "\n", styles: {} });
  };

  const visit = (node: unknown, href: string | null) => {
    if (node === null || node === undefined) return;
    if (typeof node === "string") return pushText(node, {}, href);
    if (Array.isArray(node)) {
      for (const child of node) visit(child, href);
      return;
    }
    if (!isRecord(node)) return;
    if (node.type === "text") {
      const text = typeof node.text === "string" ? node.text : String(node.text ?? "");
      return pushText(text, normaliseStyles(node.styles, schema), href);
    }
    if (node.type === "hardBreak") return pushBreak();
    if (node.type === "link") {
      const target = typeof node.href === "string" && node.href ? node.href : href;
      return visit(node.content, target);
    }
    const spec = typeof node.type === "string" ? schema.inline[node.type] : undefined;
    if (spec) {
      const inline: CustomInline = {
        type: node.type,
        props: normaliseProps(node.props, spec.props),
      };
      if (spec.content === "styled") inline.content = normaliseInline(node.content, schema);
      out.push(inline);
      return;
    }
    if (node.content !== undefined) return visit(node.content, href);
    if (typeof node.text === "string") pushText(node.text, {}, href);
  };

  visit(input, null);
  return out;
}

function normaliseCell(cell: unknown, schema: BlockSchemaManifest): TableCellJson {
  const container =
    isRecord(cell) && (cell.type === "tableCell" || (cell.type === undefined && "content" in cell));
  const props = normaliseProps(
    container ? (cell as any).props : {},
    TABLE_CELL_PROPS,
  ) as TableCellJson["props"];
  props.colspan = Math.max(1, Math.floor(props.colspan));
  props.rowspan = Math.max(1, Math.floor(props.rowspan));
  return {
    type: "tableCell",
    content: normaliseInline(container ? (cell as any).content : cell, schema),
    props,
  };
}

const positive = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

export function normaliseTable(input: unknown, schema: BlockSchemaManifest): TableContentJson {
  const source = isRecord(input) ? input : {};
  const rows = (Array.isArray(source.rows) ? source.rows : [])
    .map((row: unknown) => ({
      cells: (isRecord(row) && Array.isArray(row.cells) ? row.cells : []).map((cell: unknown) =>
        normaliseCell(cell, schema),
      ),
    }))
    .filter((row: { cells: TableCellJson[] }) => row.cells.length > 0);
  if (!rows.length) rows.push({ cells: [normaliseCell([], schema)] });
  const width = rows[0]!.cells.reduce(
    (total: number, cell: TableCellJson) => total + cell.props.colspan,
    0,
  );
  const given = Array.isArray(source.columnWidths) ? source.columnWidths : [];
  const table: TableContentJson = {
    type: "tableContent",
    columnWidths: Array.from({ length: Math.max(width, given.length) }, (_, i) =>
      positive(given[i]),
    ),
    rows,
  };
  const headerRows = positive(source.headerRows);
  const headerCols = positive(source.headerCols);
  if (headerRows) table.headerRows = Math.floor(headerRows);
  if (headerCols) table.headerCols = Math.floor(headerCols);
  return table;
}

const emptyParagraph = (schema: BlockSchemaManifest): BlockJson => ({
  id: newId(),
  type: "paragraph",
  props: normaliseProps({}, schema.blocks.paragraph?.props ?? {}),
  content: [],
  children: [],
});

const hasInlineContent = (content: unknown): boolean =>
  typeof content === "string" || Array.isArray(content);

function normaliseColumn(raw: Record<string, any>, schema: BlockSchemaManifest): BlockJson {
  const children = normaliseBlocks(raw.children, schema).flatMap((child) =>
    child.type === "columnList" ? child.children.flatMap((column) => column.children) : [child],
  );
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
    type: "column",
    props: normaliseProps(raw.props, schema.blocks.column?.props ?? {}),
    children: children.length ? children : [emptyParagraph(schema)],
  };
}

function normaliseBlock(raw: unknown, schema: BlockSchemaManifest): BlockJson[] {
  if (!isRecord(raw) || typeof raw.type !== "string") return [];
  const id = typeof raw.id === "string" && raw.id ? raw.id : newId();

  if (raw.type === "columnList" || raw.type === "column") {
    const list = raw.type === "columnList" && schema.blocks.columnList && schema.blocks.column;
    const sources: unknown[] =
      raw.type === "column" ? [raw] : Array.isArray(raw.children) ? raw.children : [];
    const columns = sources
      .filter((child): child is Record<string, any> => isRecord(child))
      .map((child) => (child.type === "column" ? child : { type: "column", children: [child] }))
      .map((child) => normaliseColumn(child, schema));
    if (list && columns.length >= 2)
      return [
        {
          id,
          type: "columnList",
          props: normaliseProps(raw.props, schema.blocks.columnList!.props),
          children: columns,
        },
      ];
    return columns.flatMap((column) => column.children);
  }

  const children = normaliseBlocks(raw.children, schema, raw.type);
  const spec = schema.blocks[raw.type];
  if (!spec || spec.group !== "blockContent") {
    if (!hasInlineContent(raw.content)) return children;
    const paragraph = schema.blocks.paragraph;
    if (!paragraph) return children;
    return [
      {
        id,
        type: "paragraph",
        props: normaliseProps(raw.props, paragraph.props),
        content: normaliseInline(raw.content, schema),
        children,
      },
    ];
  }

  const block: BlockJson = {
    id,
    type: raw.type,
    props: normaliseProps(raw.props, spec.props),
    children,
  };
  if (spec.content === "inline") block.content = normaliseInline(raw.content, schema);
  else if (spec.content === "table") block.content = normaliseTable(raw.content, schema);
  return [block];
}

function tabWith(tab: BlockJson, children: BlockJson[]): BlockJson {
  return { ...tab, children };
}

/** Tabs hold only tabs, each tab holds at least one block, and a tab outside tabs is unwrapped. */
function shapeTabs(blocks: BlockJson[], parent: string | null, schema: BlockSchemaManifest) {
  if (!schema.blocks.tabs || !schema.blocks.tab) return blocks;
  if (parent !== "tabs") {
    const out: BlockJson[] = [];
    for (const block of blocks) {
      if (block.type === "tab") out.push(...block.children);
      else if (block.type === "tabs" && !block.children.length) continue;
      else out.push(block);
    }
    return out;
  }
  const tabs: BlockJson[] = [];
  const lead: BlockJson[] = [];
  for (const block of blocks) {
    if (block.type === "tab") tabs.push(block);
    else if (tabs.length) {
      const last = tabs[tabs.length - 1]!;
      tabs[tabs.length - 1] = tabWith(last, [...last.children, block]);
    } else lead.push(block);
  }
  if (lead.length) {
    if (tabs.length) tabs[0] = tabWith(tabs[0]!, [...lead, ...tabs[0]!.children]);
    else
      tabs.push({
        id: newId(),
        type: "tab",
        props: normaliseProps({ title: "Tab 1" }, schema.blocks.tab.props),
        children: lead,
      });
  }
  return tabs.map((tab) => (tab.children.length ? tab : tabWith(tab, [emptyParagraph(schema)])));
}

export function normaliseBlocks(
  input: unknown,
  schema: BlockSchemaManifest,
  parent: string | null = null,
): BlockJson[] {
  if (!Array.isArray(input)) return [];
  return shapeTabs(
    input.flatMap((raw) => normaliseBlock(raw, schema)),
    parent,
    schema,
  );
}

export const isBlankBlock = (block: BlockJson): boolean =>
  block.type === "paragraph" &&
  (!Array.isArray(block.content) || block.content.length === 0) &&
  !block.children?.length;

export const isBlankDocument = (blocks: BlockJson[]): boolean => blocks.every(isBlankBlock);

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function mentionDateText(value: unknown): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(typeof value === "string" ? value : "");
  if (!match) return "";
  const month = MONTH_NAMES[Number(match[2]) - 1];
  return month ? `${month} ${Number(match[3])}, ${match[1]}` : "";
}

export function mentionText(props: Record<string, unknown> | undefined): string {
  const p = props ?? {};
  const label = typeof p.label === "string" ? p.label : "";
  if (p.kind === "date") return `@${mentionDateText(p.date) || label || "date"}`;
  if (p.kind === "link") return label || (typeof p.url === "string" ? p.url : "");
  if (p.kind === "page") return label || "Untitled";
  return `@${label || (typeof p.id === "string" ? p.id : "")}`;
}

export function mentionHref(props: Record<string, unknown> | undefined): string | null {
  const p = props ?? {};
  if (p.kind === "page" && typeof p.id === "string" && p.id) return `/${p.id}`;
  if (p.kind === "link" && typeof p.url === "string" && /^https?:\/\//i.test(p.url)) return p.url;
  return null;
}
