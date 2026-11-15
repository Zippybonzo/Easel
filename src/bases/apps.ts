import {
  FORM_FIELD_TYPES,
  type FormConfig,
  type PublicForm,
  type PublicFormField,
  toPublicForm,
} from "./forms";
import {
  type ElementConfig,
  type ElementType,
  type InterfaceElement,
  type InterfaceLayout,
  PAGE_RECORD,
  type RecordOpen,
} from "./interfaces";
import { operatorKind } from "./operators";
import type { DateBucket } from "./time-series";
import type {
  BaseField,
  BaseTable,
  BaseView,
  FieldConfig,
  FieldType,
  FilterGroup,
  SortSpec,
} from "./types";

/**
 * An app is a set of interface pages with its own navigation that can be published at its own
 * URL. This file is the model both sides share: what an app's definition is, what each element
 * resolves to (its table, the fields it shows, the fields it lets people change), and the
 * description of it that is safe to hand to whoever opens the app.
 */

export type AppAccess = "link" | "signed_in" | "members";
export type AppPermission = "view" | "submit" | "edit";
export type AppRowScope = "all" | "own";

export type AppSettings = {
  /** Who can open the published app. */
  access: AppAccess;
  /** What they may do: look, add records through its forms, or everything its pages offer. */
  permission: AppPermission;
  /** `own` shows each signed-in visitor only the records they created. */
  rowScope: AppRowScope;
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  access: "members",
  permission: "edit",
  rowScope: "all",
};

export const ACCESS_LABELS: Record<AppAccess, { label: string; hint: string }> = {
  link: { label: "Anyone with the link", hint: "No sign-in needed" },
  signed_in: { label: "Anyone signed in", hint: "Any Easel account" },
  members: { label: "Workspace members", hint: "Guests and outsiders are kept out" },
};

export const PERMISSION_LABELS: Record<AppPermission, { label: string; hint: string }> = {
  view: { label: "View only", hint: "Nothing can be added or changed" },
  submit: { label: "Add records", hint: "Forms work; nothing else can be changed" },
  edit: { label: "Add and edit", hint: "Forms, editable fields and buttons all work" },
};

export const ROW_SCOPE_LABELS: Record<AppRowScope, { label: string; hint: string }> = {
  all: { label: "Every record the app shows", hint: "The same for everyone" },
  own: { label: "Only records they created", hint: "People sign in and see their own" },
};

export function normaliseSettings(raw: unknown): AppSettings {
  const s = (raw ?? {}) as Partial<AppSettings>;
  return {
    access: s.access === "link" || s.access === "signed_in" ? s.access : "members",
    permission: s.permission === "view" || s.permission === "submit" ? s.permission : "edit",
    rowScope: s.rowScope === "own" ? "own" : "all",
  };
}

/** What a permission level allows, before the element being used has its say. */
export const capabilities = (permission: AppPermission) => ({
  submit: permission === "submit" || permission === "edit",
  edit: permission === "edit",
});

export type AppDTO = {
  id: string;
  name: string;
  icon: string | null;
  position: number;
  settings: AppSettings;
  token: string;
  url: string;
  publishedAt: string | null;
  /** The pages differ from what was last published. */
  dirty: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AppPageDef = { id: string; name: string; layout: InterfaceLayout };
export type AppFormDef = { tableId: string; name: string; config: FormConfig };
export type AppViewDef = { tableId: string; filter: FilterGroup | null; sorts: SortSpec[] };

/**
 * Everything the runtime needs to serve an app, and nothing it reads from elsewhere at
 * request time except the base's tables and fields. Publishing stores one of these; the
 * builder's preview builds one from the pages as they stand.
 */
export type AppDef = {
  v: 1;
  name: string;
  icon: string | null;
  pages: AppPageDef[];
  /** The forms its elements use, as they were when the definition was built. */
  forms: Record<string, AppFormDef>;
  /** The filter and order of each view an element reads its records from. */
  views: Record<string, AppViewDef>;
};

export type AppSchema = { tables: BaseTable[]; fields: BaseField[] };

const DATA_TYPES = new Set<ElementType>(["number", "chart", "list", "kanban", "filter"]);
const RECORD_SOURCES = new Set<ElementType>(["list", "kanban"]);

/**
 * `freeze` (the base's tables and fields) writes out the fields each list, kanban and detail
 * shows where its settings say "the defaults". A published app is built this way, so a field
 * added to a table later is not in the app until someone publishes again.
 */
export function buildAppDef(
  app: { name: string; icon: string | null },
  pages: { id: string; name: string; position: number; layout: InterfaceLayout }[],
  forms: { id: string; tableId: string; name: string; config: FormConfig }[],
  views: BaseView[],
  freeze?: AppSchema,
): AppDef {
  const ordered = [...pages].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
  const def: AppDef = {
    v: 1,
    name: app.name,
    icon: app.icon,
    pages: ordered.map((p) => ({
      id: p.id,
      name: p.name,
      layout: {
        elements: p.layout.elements ?? [],
        recordTableId: p.layout.recordTableId ?? null,
        hidden: !!p.layout.hidden,
      },
    })),
    forms: {},
    views: {},
  };
  const formById = new Map(forms.map((f) => [f.id, f]));
  const viewById = new Map(views.map((v) => [v.id, v]));
  for (const page of def.pages)
    for (const el of page.layout.elements) {
      const c = el.config ?? {};
      const usesForm = el.type === "form" || (el.type === "button" && c.action === "form");
      const form = usesForm && c.formId ? formById.get(c.formId) : undefined;
      if (form)
        def.forms[form.id] = { tableId: form.tableId, name: form.name, config: form.config };
      const view = DATA_TYPES.has(el.type) && c.viewId ? viewById.get(c.viewId) : undefined;
      if (view && view.tableId === c.tableId)
        def.views[view.id] = {
          tableId: view.tableId,
          filter: view.config.filter ?? null,
          sorts: view.config.sorts ?? [],
        };
    }
  if (freeze)
    for (const page of def.pages)
      page.layout.elements = page.layout.elements.map((el) => {
        if (el.type !== "list" && el.type !== "kanban" && el.type !== "detail") return el;
        const tableId = elementTableId(def, page, el);
        const fields = tableFields(freeze, tableId);
        const primaryId = primaryField(freeze, tableId)?.id ?? null;
        const shown =
          el.type === "detail"
            ? detailFields(el, fields, primaryId)
            : listColumns(el, fields, primaryId);
        return { ...el, config: { ...el.config, fieldIds: shown.map((f) => f.id), frozen: true } };
      });
  return def;
}

/** JSON with object keys in a fixed order, so two equal definitions compare equal as text. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v as object)
            .sort()
            .map((k) => [k, (v as Record<string, unknown>)[k]]),
        )
      : v,
  );
}

// ---------------------------------------------------------------- what an element resolves to

export const tableFields = (schema: AppSchema, tableId: string | null | undefined): BaseField[] =>
  tableId
    ? schema.fields.filter((f) => f.tableId === tableId).sort((a, b) => a.position - b.position)
    : [];

export const primaryField = (schema: AppSchema, tableId: string | null | undefined) => {
  const table = schema.tables.find((t) => t.id === tableId);
  return table?.primaryFieldId
    ? (schema.fields.find((f) => f.id === table.primaryFieldId && f.tableId === table.id) ?? null)
    : null;
};

/** The list or kanban a detail or button takes its record from, when it is not the page's. */
export function sourceElement(page: AppPageDef, el: InterfaceElement): InterfaceElement | null {
  const id = el.config?.sourceElementId;
  if (!id || id === PAGE_RECORD) return null;
  return page.layout.elements.find((e) => e.id === id && RECORD_SOURCES.has(e.type)) ?? null;
}

/** The table whose record a detail or button works on. */
export function recordTableId(page: AppPageDef, el: InterfaceElement): string | null {
  if (el.config?.sourceElementId === PAGE_RECORD) return page.layout.recordTableId ?? null;
  return sourceElement(page, el)?.config?.tableId ?? null;
}

/** The table an element reads or writes, or null while it is not set up. */
export function elementTableId(def: AppDef, page: AppPageDef, el: InterfaceElement): string | null {
  const c = el.config ?? {};
  if (DATA_TYPES.has(el.type)) return c.tableId ?? null;
  if (el.type === "detail") return recordTableId(page, el);
  if (el.type === "form") return def.forms[c.formId ?? ""]?.tableId ?? null;
  if (el.type === "button")
    return c.action === "form"
      ? (def.forms[c.formId ?? ""]?.tableId ?? null)
      : recordTableId(page, el);
  return null;
}

/** How well a field type reads as a column of a list; types not listed are left out. */
const COLUMN_RANK: Partial<Record<FieldType, number>> = {
  single_select: 1,
  date: 2,
  currency: 3,
  number: 3,
  user: 4,
  multi_select: 5,
  rating: 6,
  percent: 6,
  checkbox: 7,
  email: 8,
  phone: 8,
  link: 9,
  text: 9,
  url: 10,
  formula: 10,
  rollup: 10,
  count: 10,
  created_time: 11,
};

/** Columns for a list nobody has configured: the fields that say most in least space. */
export function autoColumns(fields: BaseField[], primaryId: string | null, max = 4): BaseField[] {
  return fields
    .filter((f) => f.id !== primaryId && COLUMN_RANK[f.type] !== undefined)
    .map((f, i) => ({ f, i, rank: COLUMN_RANK[f.type]! }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.f);
}

const pick = (fields: BaseField[], ids: string[] | undefined): BaseField[] =>
  (ids ?? [])
    .map((id) => fields.find((f) => f.id === id))
    .filter((f): f is BaseField => !!f && f.type !== "button");

/** A list's columns beside the record's name. */
export function listColumns(
  el: InterfaceElement,
  fields: BaseField[],
  primaryId: string | null,
): BaseField[] {
  const chosen = pick(fields, el.config?.fieldIds).filter((f) => f.id !== primaryId);
  if (chosen.length || el.config?.frozen) return chosen;
  return autoColumns(fields, primaryId, el.type === "kanban" ? 0 : 4);
}

/** The fields a detail shows under the record's name, in the table's order. */
export function detailFields(
  el: InterfaceElement,
  fields: BaseField[],
  primaryId: string | null,
): BaseField[] {
  const ids = el.config?.fieldIds;
  const shown = fields.filter((f) => f.type !== "button" && f.id !== primaryId);
  return ids?.length || el.config?.frozen ? shown.filter((f) => ids?.includes(f.id)) : shown;
}

/** The fields a detail lets people change: only types a form could ask for. */
export function editableFields(el: InterfaceElement, fields: BaseField[]): BaseField[] {
  const ids = new Set(el.config?.editableFieldIds ?? []);
  return fields.filter((f) => ids.has(f.id) && FORM_FIELD_TYPES.has(f.type));
}

/** The values a button's "update the record" action writes, limited to fields it may set. */
export function actionValues(el: InterfaceElement, fields: BaseField[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [fieldId, value] of Object.entries(el.config?.values ?? {})) {
    const field = fields.find((f) => f.id === fieldId);
    if (field && FORM_FIELD_TYPES.has(field.type)) out[fieldId] = value;
  }
  return out;
}

/** Every field whose values an element may hand to the person looking at it. */
export function exposedFields(
  def: AppDef,
  schema: AppSchema,
  page: AppPageDef,
  el: InterfaceElement,
): BaseField[] {
  const tableId = elementTableId(def, page, el);
  const fields = tableFields(schema, tableId);
  const primary = primaryField(schema, tableId);
  const out = new Map<string, BaseField>();
  const add = (list: (BaseField | null | undefined)[]) => {
    for (const f of list) if (f) out.set(f.id, f);
  };
  if (el.type === "list") add([primary, ...listColumns(el, fields, primary?.id ?? null)]);
  else if (el.type === "kanban")
    add([
      primary,
      fields.find((f) => f.id === el.config?.stackFieldId && f.type === "single_select"),
      ...listColumns(el, fields, primary?.id ?? null),
    ]);
  else if (el.type === "detail")
    add([primary, ...detailFields(el, fields, primary?.id ?? null), ...editableFields(el, fields)]);
  return [...out.values()];
}

/** Lists and kanbans anywhere in the app that open `page` for one of their records. */
export function openersOf(def: AppDef, page: AppPageDef): InterfaceElement[] {
  const tableId = page.layout.recordTableId;
  if (!tableId) return [];
  const out: InterfaceElement[] = [];
  for (const p of def.pages)
    for (const el of p.layout.elements) {
      const c = el.config ?? {};
      if (
        RECORD_SOURCES.has(el.type) &&
        c.tableId === tableId &&
        c.targetPageId === page.id &&
        (c.open === "panel" || c.open === "page")
      )
        out.push(el);
    }
  return out;
}

/**
 * The lists and kanbans through which an element's record must be visible: its own source, or,
 * for the page's record, every list that opens the page. A record none of them shows cannot be
 * read or changed through the element, whatever id a request carries.
 */
export function recordSources(
  def: AppDef,
  page: AppPageDef,
  el: InterfaceElement,
): InterfaceElement[] {
  if (el.config?.sourceElementId === PAGE_RECORD) return openersOf(def, page);
  const source = sourceElement(page, el);
  return source ? [source] : [];
}

/** Only web and mail links leave an app; anything else (scripts, data) is dropped. */
export function safeUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (!s || s.length > 2048) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  try {
    const url = new URL(s);
    return url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- what the visitor is told

export type PublicField = {
  id: string;
  name: string;
  type: FieldType;
  config: Pick<
    FieldConfig,
    | "options"
    | "precision"
    | "thousands"
    | "symbol"
    | "max"
    | "includeTime"
    | "dateFormat"
    | "multiple"
    | "resultKind"
  >;
};

export const toPublicField = (f: BaseField): PublicField => ({
  id: f.id,
  name: f.name,
  type: f.type,
  config: {
    options: f.config.options,
    precision: f.config.precision,
    thousands: f.config.thousands,
    symbol: f.config.symbol,
    max: f.config.max,
    includeTime: f.config.includeTime,
    dateFormat: f.config.dateFormat,
    multiple: f.config.multiple,
    resultKind: f.config.resultKind,
  },
});

/** A public field as the value helpers expect one. */
export const asBaseField = (f: PublicField): BaseField => ({
  id: f.id,
  tableId: "",
  name: f.name,
  type: f.type,
  config: f.config,
  position: 0,
});

/** A field as a form question, for editing a record in place. */
export const asQuestion = (f: PublicField): PublicFormField => ({
  fieldId: f.id,
  type: f.type,
  label: f.name,
  help: "",
  required: false,
  defaultValue: null,
  showIf: null,
  config: f.config,
});

export type PublicAction =
  | { kind: "automation"; record: boolean }
  | { kind: "form" }
  | { kind: "update" }
  | { kind: "delete" }
  | { kind: "page"; pageId: string }
  | { kind: "url"; url: string };

export type PublicElement = {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Why the element has nothing to show; only seen while building. */
  hint: string | null;
  title?: string;
  text?: string;
  /** Groups the elements a filter control applies to. Never accepted back from a request. */
  tableId?: string | null;
  tableName?: string;
  fn?: ElementConfig["fn"];
  format?: ElementConfig["format"];
  chart?: ElementConfig["chart"];
  bucket?: DateBucket | null;
  cumulative?: boolean;
  group?: PublicField;
  value?: PublicField;
  primary?: PublicField | null;
  fields?: PublicField[];
  stack?: PublicField;
  /** Field ids the detail lets people change. */
  editable?: string[];
  searchable?: boolean;
  sortable?: boolean;
  pageSize?: number;
  open?: RecordOpen;
  targetPageId?: string | null;
  /** detail / button: the list it follows, or `PAGE_RECORD`. */
  source?: string | null;
  filter?: PublicField;
  action?: PublicAction;
  label?: string;
  color?: string;
  confirm?: string;
  done?: string;
  form?: PublicForm;
  /** form element: the page already says what the form is for. */
  hideTitle?: boolean;
};

export type PublicPage = {
  id: string;
  name: string;
  /** Listed in the app's navigation. */
  nav: boolean;
  /** Shows one record; opened from a list. */
  record: boolean;
  elements: PublicElement[];
};

export type PublicApp = {
  name: string;
  icon: string | null;
  pages: PublicPage[];
  can: { submit: boolean; edit: boolean };
  viewer: { signedIn: boolean; name: string | null };
  /** Each visitor sees only the records they created. */
  ownOnly: boolean;
  /** The draft, shown to someone who can open the base. */
  preview: boolean;
  workspaceName: string;
  /** When set, writes from people who are not signed in carry a Turnstile token. */
  turnstileSiteKey: string | null;
};

/** A record as an app hands it out: only the cells its element shows, people as names. */
export type PublicRecord = { id: number; cells: Record<string, unknown> };

/** What a request may say about a read. Everything else comes from the app's definition. */
export type ElementQuery = {
  /** detail: the record to show, which must be visible through the element's source. */
  recordId?: number;
  /** list: text to look for in the columns shown. */
  search?: string;
  /** list: one of the columns shown. */
  sort?: { fieldId: string; dir: "asc" | "desc" } | null;
  offset?: number;
  /** Values of the page's filter controls, by the control's element id. */
  controls?: Record<string, unknown>;
};

export type ChartPointDTO = { key: unknown; value: number; count: number };

export type ElementData =
  | { kind: "points"; points: ChartPointDTO[] }
  | { kind: "records"; records: PublicRecord[]; total: number; offset: number; pageSize: number }
  | { kind: "record"; record: PublicRecord | null };

export const DEFAULT_PAGE_SIZE = 25;
export const clampPageSize = (n: unknown) =>
  Math.max(5, Math.min(100, Math.round(Number(n) || DEFAULT_PAGE_SIZE)));

const AUTOMATION_HINT = "Pick an automation in the settings";

export function describeElement(
  def: AppDef,
  schema: AppSchema,
  page: AppPageDef,
  el: InterfaceElement,
): PublicElement {
  const c = el.config ?? {};
  const out: PublicElement = {
    id: el.id,
    type: el.type,
    x: el.x,
    y: el.y,
    w: el.w,
    h: el.h,
    hint: null,
  };
  const tableId = elementTableId(def, page, el);
  const table = schema.tables.find((t) => t.id === tableId) ?? null;
  const fields = tableFields(schema, table?.id);
  const primary = primaryField(schema, table?.id);
  const pub = (f: BaseField | null | undefined) => (f ? toPublicField(f) : undefined);
  if (c.title) out.title = c.title;
  switch (el.type) {
    case "heading":
    case "text":
      out.text = c.text ?? "";
      break;
    case "divider":
      break;
    case "number":
    case "chart": {
      out.tableId = table?.id ?? null;
      out.tableName = table?.name;
      out.fn = c.fn ?? "count";
      out.value = pub(fields.find((f) => f.id === c.valueFieldId));
      if (!table) out.hint = "Pick a table in the settings";
      if (el.type === "number") {
        out.format = c.format ?? "plain";
        break;
      }
      const group = fields.find((f) => f.id === c.groupFieldId);
      out.group = pub(group);
      out.chart = c.chart ?? "bar";
      out.bucket = group && operatorKind(group) === "date" ? (c.bucket ?? null) : null;
      out.cumulative = !!out.bucket && !!c.cumulative;
      if (table && !group) out.hint = "Pick a field to group by";
      break;
    }
    case "list":
    case "kanban": {
      out.tableId = table?.id ?? null;
      out.tableName = table?.name;
      out.primary = pub(primary) ?? null;
      out.fields = listColumns(el, fields, primary?.id ?? null).map(toPublicField);
      const target = def.pages.find((p) => p.id === c.targetPageId);
      const opens =
        (c.open === "panel" || c.open === "page") &&
        !!target &&
        !!table &&
        target.layout.recordTableId === table.id;
      out.open = opens ? c.open : c.open === "none" ? "none" : "select";
      out.targetPageId = opens ? target!.id : null;
      if (!table) out.hint = "Pick a table in the settings";
      if (el.type === "list") {
        out.searchable = c.searchable !== false;
        out.sortable = c.sortable !== false;
        out.pageSize = clampPageSize(c.pageSize);
      } else {
        const stack = fields.find((f) => f.id === c.stackFieldId && f.type === "single_select");
        out.stack = pub(stack);
        if (table && !stack) out.hint = "Pick a single select field to stack by";
      }
      break;
    }
    case "detail": {
      out.source = c.sourceElementId ?? null;
      out.tableId = table?.id ?? null;
      out.primary = pub(primary) ?? null;
      out.fields = detailFields(el, fields, primary?.id ?? null).map(toPublicField);
      out.editable = editableFields(el, fields).map((f) => f.id);
      if (!table)
        out.hint =
          c.sourceElementId === PAGE_RECORD
            ? "Make this a record page in the page settings"
            : "Pick a list to follow in the settings";
      break;
    }
    case "filter": {
      out.tableId = table?.id ?? null;
      const field = fields.find((f) => f.id === c.filterFieldId);
      out.filter = pub(field);
      if (!field) out.hint = "Pick a field to filter by";
      break;
    }
    case "form": {
      const form = def.forms[c.formId ?? ""];
      if (form && table) {
        out.form = toPublicForm(form.config, fields);
        out.tableName = table.name;
        out.hideTitle = !!c.hideTitle;
      } else out.hint = "Pick a form in the settings";
      break;
    }
    case "button": {
      out.color = c.color ?? "blue";
      out.source = c.sourceElementId ?? null;
      if (c.confirm) out.confirm = c.confirm;
      if (c.done) out.done = c.done;
      const action = c.action ?? "automation";
      if (action === "form") {
        const form = def.forms[c.formId ?? ""];
        if (form && table) {
          out.form = toPublicForm(form.config, fields);
          out.action = { kind: "form" };
          out.label = c.label || form.name;
        } else out.hint = "Pick a form in the settings";
      } else if (action === "page") {
        const target = def.pages.find((p) => p.id === c.targetPageId && !p.layout.recordTableId);
        if (target) {
          out.action = { kind: "page", pageId: target.id };
          out.label = c.label || target.name;
        } else out.hint = "Pick a page in the settings";
      } else if (action === "url") {
        const url = safeUrl(c.url);
        if (url) {
          out.action = { kind: "url", url };
          out.label = c.label || "Open link";
        } else out.hint = "Add a web address in the settings";
      } else if (action === "update") {
        if (!table) out.hint = "Pick which record the button changes";
        else if (!Object.keys(actionValues(el, fields)).length)
          out.hint = "Pick the values the button sets";
        else {
          out.action = { kind: "update" };
          out.label = c.label || "Update";
        }
      } else if (action === "delete") {
        if (!table) out.hint = "Pick which record the button deletes";
        else {
          out.action = { kind: "delete" };
          out.label = c.label || "Delete";
          out.color = c.color ?? "red";
        }
      } else if (c.automationId) {
        out.action = { kind: "automation", record: !!table };
        out.label = c.label || "Run";
      } else out.hint = AUTOMATION_HINT;
      break;
    }
  }
  return out;
}

export function describePages(def: AppDef, schema: AppSchema): PublicPage[] {
  return def.pages.map((page) => ({
    id: page.id,
    name: page.name,
    nav: !page.layout.hidden && !page.layout.recordTableId,
    record: !!page.layout.recordTableId,
    elements: [...page.layout.elements]
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((el) => describeElement(def, schema, page, el)),
  }));
}

// ---------------------------------------------------------------- defaults

const first = (fields: BaseField[], ...types: FieldType[]) => {
  for (const type of types) {
    const found = fields.find((f) => f.type === type);
    if (found) return found;
  }
  return undefined;
};

export const guessGroupField = (fields: BaseField[]) =>
  first(fields, "single_select", "multi_select", "date", "checkbox", "user", "created_time");
export const guessStackField = (fields: BaseField[]) => first(fields, "single_select");
export const guessFilterField = (fields: BaseField[]) =>
  first(fields, "single_select", "multi_select", "checkbox", "date", "text");
export const guessValueField = (fields: BaseField[]) =>
  first(fields, "currency", "number", "percent", "rating");

/** The table most of a page is about: its record table, else the one its elements use most. */
export function pageTableId(layout: InterfaceLayout, schema: AppSchema): string | null {
  if (layout.recordTableId) return layout.recordTableId;
  const counts = new Map<string, number>();
  for (const el of layout.elements)
    if (el.config?.tableId) counts.set(el.config.tableId, (counts.get(el.config.tableId) ?? 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return best ?? [...schema.tables].sort((a, b) => a.position - b.position)[0]?.id ?? null;
}

/**
 * The configuration a data element gets for a table, so picking a table (or adding the
 * element) leaves something that already works: a grouping for a chart, a stack for a kanban,
 * a field for a filter.
 */
export function tableDefaults(
  type: ElementType,
  tableId: string | null,
  schema: AppSchema,
): ElementConfig {
  const fields = tableFields(schema, tableId);
  const base: ElementConfig = {
    tableId,
    viewId: null,
    groupFieldId: null,
    valueFieldId: null,
    stackFieldId: null,
    filterFieldId: null,
    fieldIds: [],
  };
  if (type === "number") return { ...base, fn: "count" };
  if (type === "chart") {
    const group = guessGroupField(fields);
    const dated = !!group && operatorKind(group) === "date";
    return {
      ...base,
      fn: "count",
      groupFieldId: group?.id ?? null,
      chart: dated ? "line" : "bar",
      bucket: dated ? "month" : null,
    };
  }
  if (type === "kanban") return { ...base, stackFieldId: guessStackField(fields)?.id ?? null };
  if (type === "filter") return { ...base, filterFieldId: guessFilterField(fields)?.id ?? null };
  if (type === "list") return { ...base, searchable: true, sortable: true };
  return base;
}

/** A new element's configuration on a page, chosen from what the page already holds. */
export function elementDefaults(
  type: ElementType,
  ctx: {
    schema: AppSchema;
    page: { id: string; layout: InterfaceLayout };
    pages: { id: string; name: string; layout: InterfaceLayout }[];
    forms: { id: string; tableId: string }[];
  },
): ElementConfig {
  const { schema, page } = ctx;
  const tableId = pageTableId(page.layout, schema);
  const onRecordPage = !!page.layout.recordTableId;
  const sources = page.layout.elements.filter((e) => RECORD_SOURCES.has(e.type));
  const recordSource = onRecordPage ? PAGE_RECORD : (sources[0]?.id ?? null);
  switch (type) {
    case "number":
    case "chart":
    case "filter":
      return tableDefaults(type, tableId, schema);
    case "list":
    case "kanban": {
      const recordPage = ctx.pages.find(
        (p) => p.id !== page.id && p.layout.recordTableId && p.layout.recordTableId === tableId,
      );
      return {
        ...tableDefaults(type, tableId, schema),
        open: recordPage ? "panel" : "select",
        targetPageId: recordPage?.id ?? null,
      };
    }
    case "detail":
      return { sourceElementId: recordSource, fieldIds: [], editableFieldIds: [] };
    case "form":
      return { formId: ctx.forms.find((f) => f.tableId === tableId)?.id ?? null };
    case "button": {
      const form = ctx.forms.find((f) => f.tableId === tableId) ?? ctx.forms[0];
      if (onRecordPage) return { action: "update", sourceElementId: PAGE_RECORD, values: {} };
      return { action: "form", formId: form?.id ?? null, sourceElementId: recordSource };
    }
    default:
      return {};
  }
}
