import { formatDateValue } from "@/database/properties/date";
import { propertyType } from "@/database/properties/registry";
import type { LookupCtx, PropertyTypeId } from "@/database/properties/registry.types";
import type { PropertyDTO, RowDTO, SelectOptionDTO, ViewDTO } from "@/database/types";
import type { SessionUser } from "../../auth/session";
import { breadcrumbPaths } from "../../search";
import { getWorkspaceById } from "../../tenancy/workspaces";
import { first } from "../client";
import { defaultView, propertyMap } from "./database";
import { lookupContext } from "./lookup";
import { loadValues, queryRows, toRowDTO } from "./rows";

export const PREVIEW_BLOCKS = 40;
export const PREVIEW_ROWS = 8;
export const PREVIEW_COLUMNS = 3;
export const PREVIEW_ROW_PROPERTIES = 5;

const BLOCK_CHARS = 600;
const COLLAPSED_BUDGET = 24;
const OUTLINE_LIMIT = 80;
const OUTLINE_CHARS = 90;
const TABLE_ROWS = 6;
const TABLE_COLUMNS = 5;

export type PreviewChip = { name: string; color: string };

export type PreviewCell =
  | { type: "text"; text: string }
  | { type: "chips"; chips: PreviewChip[]; status?: true }
  | { type: "checkbox"; checked: boolean };

export type PreviewProperty = {
  id: string;
  name: string;
  type: PropertyTypeId;
  value: PreviewCell;
};

export type PreviewColumn = { id: string; name: string; type: PropertyTypeId };

export type PreviewRow = {
  id: string;
  title: string;
  icon: unknown;
  cells: Record<string, PreviewCell | null>;
};

export type DatabasePreview = {
  view: { id: string; name: string; layout: ViewDTO["layout"] } | null;
  titleName: string;
  columns: PreviewColumn[];
  rows: PreviewRow[];
  total: number;
};

export type PreviewHeading = { id: string; level: number; text: string };

export type PagePreview = {
  id: string;
  kind: "page" | "database";
  title: string;
  /** Set when the page has no title: its first line, to show (muted) in place of "Untitled". */
  firstLine?: string;
  icon: unknown;
  teamspaceId: string | null;
  lastEditedAt: string | null;
  path: { id: string; title: string }[];
  blocks: unknown[];
  truncated: boolean;
  outline: PreviewHeading[];
  properties: PreviewProperty[];
  database: DatabasePreview | null;
};

type PageRecord = {
  id: string;
  kind: "page" | "database";
  title: string | null;
  first_line: string | null;
  icon_json: string | null;
  cover_json: string | null;
  sort_index: number;
  created_at: string;
  created_by: string | null;
  last_edited_at: string | null;
  last_edited_by: string | null;
  updated_at: string | null;
  archived: number;
  properties_cache_json: string | null;
  verified_by: string | null;
  verified_at: string | null;
  verification_expires_at: string | null;
  teamspace_id: string | null;
  workspace_id: string | null;
  database_id: string | null;
  parent_type: string;
};

const COLUMN_TYPES = new Set<PropertyTypeId>([
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "checkbox",
  "url",
  "email",
  "phone",
  "unique_id",
  "person",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
]);

const ROW_PROPERTY_TYPES = new Set<PropertyTypeId>([...COLUMN_TYPES, "relation", "formula"]);

const LOOKUP_TYPES = new Set<PropertyTypeId>([
  "person",
  "created_by",
  "last_edited_by",
  "relation",
]);

const COLLAPSED_BLOCKS = new Set(["toggleListItem", "toggleHeading"]);
const CONTAINER_BLOCKS = new Set(["columnList", "column"]);

const parseJson = (value: string | null | undefined): unknown => {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function safeTimezone(timezone: string | null | undefined): string {
  if (!timezone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return "UTC";
  }
}

function clipInline(nodes: unknown[], budget: number): { nodes: unknown[]; used: number } {
  const out: unknown[] = [];
  let used = 0;
  for (const node of nodes) {
    if (used >= budget) break;
    if (isRecord(node) && node.type === "text" && typeof node.text === "string") {
      const text = node.text.slice(0, budget - used);
      used += text.length;
      out.push(text === node.text ? node : { ...node, text });
    } else if (isRecord(node) && node.type === "link" && Array.isArray(node.content)) {
      const inner = clipInline(node.content, budget - used);
      used += inner.used;
      out.push({ ...node, content: inner.nodes });
    } else {
      used += 1;
      out.push(node);
    }
  }
  return { nodes: out, used };
}

function clipContent(content: unknown): unknown {
  if (Array.isArray(content)) return clipInline(content, BLOCK_CHARS).nodes;
  if (isRecord(content) && content.type === "tableContent" && Array.isArray(content.rows))
    return {
      ...content,
      rows: content.rows.slice(0, TABLE_ROWS).map((row: unknown) => ({
        cells: (isRecord(row) && Array.isArray(row.cells) ? row.cells : [])
          .slice(0, TABLE_COLUMNS)
          .map((cell: unknown) =>
            isRecord(cell) && Array.isArray(cell.content)
              ? { ...cell, content: clipInline(cell.content, 80).nodes }
              : Array.isArray(cell)
                ? clipInline(cell, 80).nodes
                : cell,
          ),
      })),
    };
  return content;
}

const isToggleBlock = (block: Record<string, any>) =>
  COLLAPSED_BLOCKS.has(block.type) ||
  (block.type === "heading" && block.props?.isToggleable === true);

export function pruneBlocks(
  input: unknown,
  limit = PREVIEW_BLOCKS,
): { blocks: unknown[]; truncated: boolean } {
  let budget = limit;
  let hiddenBudget = COLLAPSED_BUDGET;
  let truncated = false;
  const visit = (list: unknown, hidden: boolean): unknown[] => {
    const out: unknown[] = [];
    if (!Array.isArray(list)) return out;
    for (const block of list) {
      if (!isRecord(block) || typeof block.type !== "string") continue;
      const container = CONTAINER_BLOCKS.has(block.type);
      if (!container) {
        // Children of collapsed toggles are sent so the preview can expand them, but they draw on
        // a separate, smaller budget so they never crowd out the visible part of the page.
        if ((hidden ? hiddenBudget : budget) <= 0) {
          if (!hidden) truncated = true;
          break;
        }
        if (hidden) hiddenBudget--;
        else budget--;
      }
      const children = visit(block.children, hidden || isToggleBlock(block));
      if (container && !children.length) continue;
      out.push({
        id: block.id,
        type: block.type,
        props: isRecord(block.props) ? block.props : {},
        content: clipContent(block.content),
        children,
      });
    }
    return out;
  };
  return { blocks: visit(input, false), truncated };
}

const inlineText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((node) =>
      typeof node === "string"
        ? node
        : isRecord(node) && typeof node.text === "string"
          ? node.text
          : isRecord(node)
            ? inlineText(node.content)
            : "",
    )
    .join("");
};

export function pageOutline(input: unknown): PreviewHeading[] {
  const out: PreviewHeading[] = [];
  const visit = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const block of list) {
      if (out.length >= OUTLINE_LIMIT) return;
      if (!isRecord(block)) continue;
      if (
        (block.type === "heading" || block.type === "toggleHeading") &&
        typeof block.id === "string"
      ) {
        const text = inlineText(block.content).replace(/\s+/g, " ").trim().slice(0, OUTLINE_CHARS);
        if (text)
          out.push({
            id: block.id,
            level: Math.min(6, Math.max(1, Number(block.props?.level) || 1)),
            text,
          });
      }
      visit(block.children);
    }
  };
  visit(input);
  return out;
}

function previewCell(
  prop: PropertyDTO,
  value: unknown,
  lookup: LookupCtx,
  timezone: string,
): PreviewCell | null {
  if (prop.type === "checkbox") return { type: "checkbox", checked: value === true };
  const core = propertyType(prop.type);
  if (value === null || value === undefined || core.isEmpty(value, prop.config)) return null;
  if (prop.type === "select" || prop.type === "status" || prop.type === "multi_select") {
    const ids = Array.isArray(value) ? value : [value];
    const chips = ids
      .map((id) => prop.options?.find((o) => o.id === id))
      .filter((o): o is SelectOptionDTO => !!o)
      .map((o) => ({ name: o.name, color: o.color }));
    if (!chips.length) return null;
    return prop.type === "status"
      ? { type: "chips", chips, status: true }
      : { type: "chips", chips };
  }
  let text: string;
  if (prop.type === "date")
    text = formatDateValue(value as any, { ...core.defaultConfig(), ...prop.config }, { timezone });
  else if (prop.type === "created_time" || prop.type === "last_edited_time")
    text = formatDateValue(
      { start: String(value), hasTime: true },
      {
        dateFormat: prop.config.dateFormat ?? "full",
        timeFormat: prop.config.timeFormat ?? "24",
      },
      { timezone },
    );
  else text = core.toText(value, prop.config, { ...lookup, options: prop.options, property: prop });
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 200);
  return clean ? { type: "text", text: clean } : null;
}

async function lookupFor(
  rows: RowDTO[],
  props: PropertyDTO[],
  viewer: SessionUser,
  workspaceId: string | null,
): Promise<LookupCtx> {
  const needed = props.filter((p) => LOOKUP_TYPES.has(p.type));
  if (!needed.length) return {};
  const values = new Map(
    rows.map((row) => [row.id, Object.fromEntries(needed.map((p) => [p.id, row.values[p.id]]))]),
  );
  return lookupContext(values, new Map(needed.map((p) => [p.id, p])), viewer, workspaceId);
}

function previewColumns(view: ViewDTO | null, props: Map<string, PropertyDTO>): PropertyDTO[] {
  const visible = view?.visibleProperties ?? null;
  const ordered =
    visible && (visible.length || view?.layout === "table")
      ? visible
      : [
          ...(view?.group?.propertyId ? [view.group.propertyId] : []),
          ...[...props.values()].sort((a, b) => a.sortIndex - b.sortIndex).map((p) => p.id),
        ];
  const out: PropertyDTO[] = [];
  for (const id of new Set(ordered)) {
    const prop = props.get(id);
    if (!prop || !COLUMN_TYPES.has(prop.type)) continue;
    out.push(prop);
    if (out.length === PREVIEW_COLUMNS) break;
  }
  return out;
}

async function databasePreview(
  viewer: SessionUser,
  page: PageRecord,
  timezone: string,
): Promise<DatabasePreview> {
  const [props, view, workspace] = await Promise.all([
    propertyMap(page.id),
    defaultView(page.id),
    page.workspace_id ? getWorkspaceById(page.workspace_id) : null,
  ]);
  const [result] = await Promise.all([
    queryRows({
      databaseId: page.id,
      filter: view?.filter ?? null,
      sorts: view?.sorts ?? [],
      limit: PREVIEW_ROWS,
      userId: viewer.id,
      viewer,
      timezone,
      weekStart: workspace?.settingsJson.startWeekOn,
      properties: props,
    }),
  ]);
  const columns = previewColumns(view, props);
  const lookup = await lookupFor(result.rows, columns, viewer, page.workspace_id);
  const titleProp = [...props.values()].find((p) => p.type === "title");
  return {
    view: view ? { id: view.id, name: view.name, layout: view.layout } : null,
    titleName: titleProp?.name ?? "Name",
    columns: columns.map((p) => ({ id: p.id, name: p.name, type: p.type })),
    rows: result.rows.map((row) => ({
      id: row.id,
      title: row.title,
      icon: row.icon ?? null,
      cells: Object.fromEntries(
        columns.map((p) => [p.id, previewCell(p, row.values[p.id], lookup, timezone)]),
      ),
    })),
    total: result.total,
  };
}

async function rowProperties(
  viewer: SessionUser,
  page: PageRecord,
  databaseId: string,
  timezone: string,
): Promise<PreviewProperty[]> {
  const props = await propertyMap(databaseId);
  const values = await loadValues([page.id], props);
  const row = toRowDTO(page, values.get(page.id) ?? {}, props);
  const picked = [...props.values()]
    .filter((p) => p.type !== "title" && !p.hiddenByDefault && ROW_PROPERTY_TYPES.has(p.type))
    .sort((a, b) => a.sortIndex - b.sortIndex)
    .filter((p) => {
      const value = row.values[p.id];
      return (
        value !== null && value !== undefined && !propertyType(p.type).isEmpty(value, p.config)
      );
    })
    .slice(0, PREVIEW_ROW_PROPERTIES);
  const lookup = await lookupFor([row], picked, viewer, page.workspace_id);
  const out: PreviewProperty[] = [];
  for (const prop of picked) {
    const value = previewCell(prop, row.values[prop.id], lookup, timezone);
    if (value) out.push({ id: prop.id, name: prop.name, type: prop.type, value });
  }
  return out;
}

async function documentBlocks(
  pageId: string,
): Promise<{ blocks: unknown[]; truncated: boolean; outline: PreviewHeading[] }> {
  const doc = await first<{ snapshot_json: string | null }>(
    "SELECT snapshot_json FROM page_documents WHERE page_id = ?",
    [pageId],
  );
  const snapshot = parseJson(doc?.snapshot_json);
  return { ...pruneBlocks(snapshot), outline: pageOutline(snapshot) };
}

export async function pagePreview(
  viewer: SessionUser,
  pageId: string,
  options: { timezone?: string | null } = {},
): Promise<PagePreview | null> {
  const page = await first<PageRecord>(
    `SELECT id, kind, title, first_line, icon_json, cover_json, sort_index, created_at, created_by, last_edited_at,
            last_edited_by, updated_at, archived, properties_cache_json, verified_by, verified_at,
            verification_expires_at, teamspace_id, workspace_id, database_id, parent_type
     FROM pages WHERE id = ?`,
    [pageId],
  );
  if (!page) return null;
  const timezone = safeTimezone(options.timezone);
  const isDatabase = page.kind === "database";
  const rowOf = !isDatabase && page.parent_type === "database" ? page.database_id : null;

  const [paths, document, properties, database] = await Promise.all([
    page.workspace_id
      ? breadcrumbPaths(viewer, page.workspace_id, [page.id])
      : new Map<string, { id: string; title: string }[]>(),
    isDatabase ? { blocks: [], truncated: false, outline: [] } : documentBlocks(page.id),
    rowOf ? rowProperties(viewer, page, rowOf, timezone) : [],
    isDatabase ? databasePreview(viewer, page, timezone) : null,
  ]);

  return {
    id: page.id,
    kind: isDatabase ? "database" : "page",
    title: page.title || "Untitled",
    ...(!page.title?.trim() && page.first_line ? { firstLine: page.first_line } : {}),
    icon: parseJson(page.icon_json),
    teamspaceId: page.teamspace_id,
    lastEditedAt: page.last_edited_at ?? page.updated_at ?? null,
    path: paths.get(page.id) ?? [],
    blocks: document.blocks,
    truncated: document.truncated,
    outline: document.outline,
    properties,
    database,
  };
}
