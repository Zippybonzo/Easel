import {
  type AppSettings,
  DEFAULT_APP_SETTINGS,
  guessFilterField,
  guessValueField,
  primaryField,
} from "./apps";
import { FORM_FIELD_TYPES } from "./forms";
import {
  type ElementConfig,
  type ElementType,
  type InterfaceElement,
  type InterfaceLayout,
  PAGE_RECORD,
} from "./interfaces";
import type { BaseField, BaseTable } from "./types";

/**
 * Starting points for a new app, worked out from the table it is for: which fields make good
 * columns, what is worth charting, what a person should be able to change. Every starter is a
 * complete app the moment it is created; nothing in it waits to be configured.
 */
export type StarterKind = "table" | "portal" | "dashboard" | "blank";

export const STARTERS: { kind: StarterKind; label: string; description: string; icon: string }[] = [
  {
    kind: "table",
    label: "App from a table",
    description: "Browse, search and filter records, open one to edit it, add new ones",
    icon: "LayoutDashboard",
  },
  {
    kind: "portal",
    label: "Request portal",
    description: "People send requests through a form and follow only their own",
    icon: "ClipboardList",
  },
  {
    kind: "dashboard",
    label: "Dashboard",
    description: "Numbers and charts over a table, with the records underneath",
    icon: "BarChart3",
  },
  { kind: "blank", label: "Blank app", description: "One empty page", icon: "Plus" },
];

export const starterNeedsForm = (kind: StarterKind) => kind === "table" || kind === "portal";

export type StarterPage = { id: string; name: string; layout: InterfaceLayout };

export type StarterPlan = {
  name: string;
  icon: string | null;
  settings: AppSettings;
  pages: StarterPage[];
};

/** "Tasks" → "task", "Companies" → "company"; a name that is not a plural is kept. */
export function singular(name: string): string {
  const n = name.trim();
  if (/ies$/i.test(n) && n.length > 4) return `${n.slice(0, -3)}y`;
  if (/(ses|xes|ches|shes)$/i.test(n)) return n.slice(0, -2);
  if (/s$/i.test(n) && !/(ss|us|is)$/i.test(n) && n.length > 3) return n.slice(0, -1);
  return n;
}

const FINISHED =
  /^(done|complete|completed|closed|resolved|approved|won|shipped|paid|finished|accepted)$/i;

const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);

export function buildStarter(
  kind: StarterKind,
  input: {
    table: BaseTable | null;
    /** The table's fields, in order. */
    fields: BaseField[];
    /** A form that writes to the table, for the starters that add records. */
    formId: string | null;
    baseName: string;
    newId: () => string;
  },
): StarterPlan {
  const { table, fields, formId, newId } = input;
  let row = 0;
  const el = (
    type: ElementType,
    x: number,
    y: number,
    w: number,
    h: number,
    config: ElementConfig = {},
  ): InterfaceElement => ({ id: newId(), type, x, y, w, h, config });
  const page = (
    name: string,
    elements: InterfaceElement[],
    extra: Partial<InterfaceLayout> = {},
  ): StarterPage => ({ id: newId(), name, layout: { elements, ...extra } });

  if (kind === "blank" || !table)
    return {
      name: input.baseName ? `${input.baseName} app` : "Untitled app",
      icon: null,
      settings: DEFAULT_APP_SETTINGS,
      pages: [page("Home", [])],
    };

  const tableId = table.id;
  const one = singular(table.name);
  const schema = { tables: [table], fields };
  const primary = primaryField(schema, tableId);
  const select = fields.find((f) => f.type === "single_select");
  const date = fields.find((f) => f.type === "date");
  const value = guessValueField(fields);
  const filterField = guessFilterField(fields.filter((f) => f.id !== primary?.id));
  const secondFilter = fields.find(
    (f) =>
      f.id !== filterField?.id &&
      (f.type === "single_select" || f.type === "multi_select" || f.type === "checkbox"),
  );
  const writable = fields.filter((f) => FORM_FIELD_TYPES.has(f.type)).map((f) => f.id);

  const numbers = (y: number): InterfaceElement[] => {
    const out = [el("number", 0, y, 3, 3, { tableId, title: table.name, fn: "count" })];
    if (value)
      out.push(
        el("number", 3, y, 3, 3, {
          tableId,
          title: `Total ${lowerFirst(value.name)}`,
          fn: "sum",
          valueFieldId: value.id,
          format: value.type === "currency" ? "currency" : "plain",
        }),
        el("number", 6, y, 3, 3, {
          tableId,
          title: `Average ${lowerFirst(value.name)}`,
          fn: "avg",
          valueFieldId: value.id,
          format: value.type === "currency" ? "currency" : "plain",
        }),
      );
    return out;
  };
  const charts = (y: number): InterfaceElement[] => {
    const byDate = (x: number, w: number) =>
      el("chart", x, y, w, 7, {
        tableId,
        chart: "line",
        groupFieldId: date!.id,
        bucket: "month",
        fn: value ? "sum" : "count",
        valueFieldId: value?.id ?? null,
      });
    const bySelect = (x: number, w: number, chart: "bar" | "donut" = "bar") =>
      el("chart", x, y, w, 7, { tableId, chart, groupFieldId: select!.id, fn: "count" });
    if (select && date) return [bySelect(0, 6), byDate(6, 6)];
    if (select) return [bySelect(0, 7), bySelect(7, 5, "donut")];
    if (date) return [byDate(0, 12)];
    return [];
  };
  const worthADashboard = !!(select || date || value);

  if (kind === "dashboard") {
    const elements = [...numbers(0)];
    if (filterField)
      elements.push(el("filter", 9, 0, 3, 2, { tableId, filterFieldId: filterField.id }));
    const graphs = charts(3);
    elements.push(...graphs);
    elements.push(
      el("list", 0, graphs.length ? 10 : 3, 12, 9, {
        tableId,
        searchable: true,
        sortable: true,
        open: "none",
      }),
    );
    return {
      name: `${table.name} dashboard`,
      icon: "📊",
      settings: { access: "members", permission: "view", rowScope: "all" },
      pages: [page("Overview", elements)],
    };
  }

  const recordPageId = newId();
  const recordPage = (editable: boolean): StarterPage => {
    const side: InterfaceElement[] = [];
    row = 0;
    if (editable) {
      // The one-press status change worth a button: the option that reads as finished, else
      // the last one, which is where a list of stages usually ends.
      const options = select?.config.options ?? [];
      const last = options.find((o) => FINISHED.test(o.name.trim())) ?? options[options.length - 1];
      if (select && last && options.length > 1) {
        side.push(
          el("button", 8, row, 4, 1, {
            action: "update",
            sourceElementId: PAGE_RECORD,
            values: { [select.id]: last.id },
            label: `Mark as ${lowerFirst(last.name)}`,
            color: last.color === "default" ? "blue" : last.color,
            done: `Marked as ${lowerFirst(last.name)}`,
          }),
        );
        row += 1;
      }
      side.push(
        el("button", 8, row, 4, 1, {
          action: "delete",
          sourceElementId: PAGE_RECORD,
          label: `Delete ${lowerFirst(one)}`,
          color: "red",
        }),
      );
    }
    return {
      id: recordPageId,
      name: `${one} details`,
      layout: {
        recordTableId: tableId,
        elements: [
          el("detail", 0, 0, editable ? 8 : 12, detailHeight, {
            sourceElementId: PAGE_RECORD,
            fieldIds: [],
            editableFieldIds: editable ? writable : [],
          }),
          ...side,
        ],
      },
    };
  };
  // Tall enough for the record's name and one line per field, without a long empty card.
  const shownFields = fields.filter((f) => f.type !== "button" && f.id !== primary?.id).length;
  const detailHeight = Math.max(5, Math.min(14, Math.ceil((130 + shownFields * 36) / 56)));
  // A form grows to fit its questions, so this only has to be no taller than it will be.
  const formHeight = Math.max(6, Math.min(16, 3 + Math.min(writable.length, 12) * 2));

  if (kind === "portal")
    return {
      name: `${table.name} portal`,
      icon: "📮",
      settings: { access: "signed_in", permission: "submit", rowScope: "own" },
      pages: [
        page(`New ${lowerFirst(one)}`, [
          el("form", 2, 0, 8, formHeight, { formId, hideTitle: true }),
        ]),
        page(`My ${lowerFirst(table.name)}`, [
          el("text", 0, 0, 12, 1, {
            text: `Everything you have sent in. Open one to see where it stands.`,
          }),
          el("list", 0, 1, 12, 12, {
            tableId,
            searchable: true,
            sortable: true,
            open: "panel",
            targetPageId: recordPageId,
          }),
        ]),
        recordPage(false),
      ],
    };

  // "table": browse, add, overview, and the record page lists open.
  const addPageId = newId();
  const browse: InterfaceElement[] = [];
  let x = 0;
  for (const f of [filterField, secondFilter])
    if (f) {
      browse.push(el("filter", x, 0, 3, 2, { tableId, filterFieldId: f.id }));
      x += 3;
    }
  browse.push(
    el("button", 9, 0, 3, 2, {
      action: "page",
      targetPageId: addPageId,
      label: `Add ${lowerFirst(one)}`,
      color: "blue",
    }),
    el("list", 0, 2, 12, 12, {
      tableId,
      searchable: true,
      sortable: true,
      pageSize: 25,
      open: "panel",
      targetPageId: recordPageId,
    }),
  );
  const pages: StarterPage[] = [
    page(table.name, browse),
    {
      id: addPageId,
      name: `Add ${lowerFirst(one)}`,
      layout: { elements: [el("form", 2, 0, 8, formHeight, { formId, hideTitle: true })] },
    },
  ];
  if (worthADashboard) pages.push(page("Overview", [...numbers(0), ...charts(3)]));
  pages.push(recordPage(true));
  return { name: table.name, icon: null, settings: DEFAULT_APP_SETTINGS, pages };
}
