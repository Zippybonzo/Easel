import {
  type AppDef,
  type AppPageDef,
  type ChartPointDTO,
  type ElementData,
  type ElementQuery,
  type PublicRecord,
  actionValues,
  clampPageSize,
  editableFields,
  elementTableId,
  exposedFields,
  recordSources,
  recordTableId,
  tableFields,
} from "@/bases/apps";
import type { Trigger } from "@/bases/automations";
import { toPublicForm } from "@/bases/forms";
import { type FilterState, type InterfaceElement, filterFromControls } from "@/bases/interfaces";
import { operatorKind } from "@/bases/operators";
import type { Attachment, BaseField, FilterGroup, RecordDTO, SortSpec } from "@/bases/types";
import { isEmptyValue, lookupItemText } from "@/bases/values";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { dispatchRun } from "./automations/dispatch";
import { type Member, workspaceMembers } from "./automations/people";
import { getAutomation } from "./automations/store";
import { createFromForm } from "./forms";
import { bulkDelete, updateAndEmit } from "./mutations";
import { getRecords, groupAggregate, queryRecords } from "./records";
import type { OpenBase } from "./registry";

/**
 * Serving an app. Every function here takes an element id and looks the element up in the
 * app's definition (`ctx.def`): the snapshot stored when the app was published, or the pages
 * as they stand for the builder's preview. The table, the view's filter, the fields returned,
 * the fields that may be written and the action that runs all come from that element. A
 * request contributes only what `ElementQuery` names (a record id, search text, a sort
 * column, an offset, values for the page's own filter controls), and each of those is checked
 * against the element before it is used.
 */
export type AppContext = {
  open: OpenBase;
  appId: string;
  def: AppDef;
  /** From the app's permission level (and, for a preview, the person's access to the base). */
  can: { submit: boolean; edit: boolean };
  /** Set when the app shows people only their own records: every read and write is held to it. */
  ownerId: string | null;
  viewer: { userId: string | null; member: boolean };
  mode: "published" | "draft";
};

type Found = { page: AppPageDef; el: InterfaceElement };

function findElement(ctx: AppContext, elementId: string): Found {
  for (const page of ctx.def.pages) {
    const el = page.layout.elements.find((e) => e.id === elementId);
    if (el) return { page, el };
  }
  throw notFound("That part of the app no longer exists");
}

function requireTableId(ctx: AppContext, found: Found): string {
  const tableId = elementTableId(ctx.def, found.page, found.el);
  if (!tableId || !ctx.open.schema.tables.some((t) => t.id === tableId))
    throw notFound("That part of the app is not set up");
  return tableId;
}

/** The filter and order of the view an element reads from, as frozen in the definition. */
function viewOf(ctx: AppContext, el: InterfaceElement) {
  const view = el.config?.viewId ? ctx.def.views[el.config.viewId] : undefined;
  return view && view.tableId === el.config?.tableId ? view : null;
}

const CONTROL_TEXT = 200;

/** A filter control's value, cut down to the shapes a control can produce. */
function controlValue(raw: unknown): unknown {
  if (typeof raw === "string") return raw.slice(0, CONTROL_TEXT);
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "boolean") return raw;
  if (Array.isArray(raw))
    return raw
      .filter((v) => typeof v === "string")
      .slice(0, 50)
      .map((v) => (v as string).slice(0, CONTROL_TEXT));
  if (raw && typeof raw === "object" && typeof (raw as { mode?: unknown }).mode === "string")
    return { mode: String((raw as { mode: string }).mode).slice(0, 40) };
  return undefined;
}

/**
 * The page's filter controls as a filter. Only controls that exist on the page count, each
 * filters the field its element names with the operator its field type fixes, and all are
 * ANDed onto the element's own filter, so a control can narrow what is shown and never widen it.
 */
function controlsFilter(
  ctx: AppContext,
  page: AppPageDef,
  tableId: string,
  controls: Record<string, unknown> | undefined,
): FilterGroup | null {
  if (!controls) return null;
  const fields = tableFields(ctx.open.schema, tableId);
  const state: FilterState = {};
  for (const el of page.layout.elements) {
    if (el.type !== "filter" || el.config?.tableId !== tableId) continue;
    const field = fields.find((f) => f.id === el.config?.filterFieldId);
    if (!field || field.type === "user") continue;
    const value = controlValue(controls[el.id]);
    if (value === undefined || value === "") continue;
    state[el.id] = { fieldId: field.id, tableId, value };
  }
  return filterFromControls(state, tableId, new Map(fields.map((f) => [f.id, f.type as string])));
}

async function memberNames(ctx: AppContext, fields: BaseField[]): Promise<Map<string, Member>> {
  const byId = new Map(ctx.open.schema.fields.map((f) => [f.id, f]));
  const people = (f: BaseField | undefined) =>
    !!f && (f.type === "user" || f.type === "created_by" || f.type === "modified_by");
  const needed = fields.some(
    (f) => people(f) || (f.type === "lookup" && people(byId.get(f.config.fieldId ?? ""))),
  );
  if (!needed) return new Map();
  return new Map((await workspaceMembers(ctx.open.base.workspaceId)).map((m) => [m.id, m]));
}

/**
 * A record as an app hands it out. Only the fields listed are copied, so a field the element
 * does not show is never in a response. People become display names (no ids, no emails),
 * links become their labels, attachments their file names, lookups the text of what they
 * hold; nothing that points back into the workspace leaves with the record.
 */
function publicRecord(
  ctx: AppContext,
  record: RecordDTO,
  fields: BaseField[],
  members: Map<string, Member>,
): PublicRecord {
  const byId = new Map(ctx.open.schema.fields.map((f) => [f.id, f]));
  const userName = (id: string) => members.get(id)?.name ?? "Someone";
  const cells: Record<string, unknown> = {};
  for (const f of fields) {
    const v = record.cells[f.id];
    switch (f.type) {
      case "button":
        break;
      case "user":
        cells[f.id] = (Array.isArray(v) ? v : []).map((id) => userName(String(id)));
        break;
      case "created_by":
      case "modified_by":
        cells[f.id] = v ? userName(String(v)) : null;
        break;
      case "attachment":
        // The id opens the file only through this element, for this record (`requireFile`).
        cells[f.id] = (Array.isArray(v) ? v : []).map((a) => {
          const file = a as Partial<Attachment>;
          return {
            id: String(file.id ?? ""),
            name: String(file.name ?? "File"),
            mime: String(file.mime ?? ""),
            size: Number(file.size) || 0,
          };
        });
        break;
      case "link":
        cells[f.id] = (Array.isArray(v) ? v : []).map((l) =>
          String((l as { label?: unknown }).label ?? ""),
        );
        break;
      case "lookup": {
        const target = byId.get(f.config.fieldId ?? "");
        cells[f.id] = (Array.isArray(v) ? v : [])
          .map((item) => lookupItemText(target, item, { userName }))
          .filter(Boolean);
        break;
      }
      case "formula":
        cells[f.id] = v && typeof v === "object" ? null : (v ?? null);
        break;
      default:
        cells[f.id] = v ?? null;
    }
  }
  return { id: record.id, cells };
}

/**
 * Whether a record can be reached through an element: it must be in the table, pass the
 * frozen filter of one of the lists the element takes its record from, and (in an app that
 * shows people their own records) have been created by the visitor. A record id from a
 * request is only ever used after this says yes.
 */
async function reachable(ctx: AppContext, found: Found, recordId: number): Promise<boolean> {
  const tableId = recordTableId(found.page, found.el);
  if (!tableId || !Number.isInteger(recordId) || recordId <= 0) return false;
  for (const source of recordSources(ctx.def, found.page, found.el)) {
    if (source.config?.tableId !== tableId) continue;
    if (await listed(ctx, source, recordId)) return true;
  }
  return false;
}

async function requireRecord(ctx: AppContext, found: Found, recordId: unknown): Promise<number> {
  const id = Number(recordId);
  if (!(await reachable(ctx, found, id))) throw notFound("Record not found");
  return id;
}

async function readRecord(
  ctx: AppContext,
  found: Found,
  tableId: string,
  recordId: number,
): Promise<PublicRecord | null> {
  const [record] = await getRecords(ctx.open, tableId, [recordId]);
  if (!record) return null;
  const fields = exposedFields(ctx.def, ctx.open.schema, found.page, found.el);
  return publicRecord(ctx, record, fields, await memberNames(ctx, fields));
}

/** Whether a list or kanban would show a record: its frozen filter and the row scope. */
async function listed(ctx: AppContext, el: InterfaceElement, recordId: number): Promise<boolean> {
  const tableId = el.config?.tableId;
  if (!tableId || !Number.isInteger(recordId) || recordId <= 0) return false;
  const res = await queryRecords(ctx.open, {
    tableId,
    ids: [recordId],
    filter: viewOf(ctx, el)?.filter ?? null,
    createdBy: ctx.ownerId,
    idsOnly: true,
    limit: 1,
    withTotal: false,
    withGroups: false,
  });
  return res.records.length > 0;
}

/**
 * Passes only for a file that sits in an attachment field the element shows, on a record the
 * visitor can see through that element. Anything else is "not found", whatever ids are sent.
 */
export async function requireFile(
  ctx: AppContext,
  elementId: string,
  recordId: number,
  fileId: string,
): Promise<void> {
  const missing = notFound("File not found");
  const found = findElement(ctx, elementId);
  const { el } = found;
  if (el.type !== "list" && el.type !== "kanban" && el.type !== "detail") throw missing;
  const tableId = elementTableId(ctx.def, found.page, el);
  if (!tableId || !ctx.open.schema.tables.some((t) => t.id === tableId)) throw missing;
  const visible =
    el.type === "detail" ? await reachable(ctx, found, recordId) : await listed(ctx, el, recordId);
  if (!visible) throw missing;
  const [record] = await getRecords(ctx.open, tableId, [recordId]);
  const fields = exposedFields(ctx.def, ctx.open.schema, found.page, el).filter(
    (f) => f.type === "attachment",
  );
  const shown = fields.some((f) =>
    (Array.isArray(record?.cells[f.id]) ? (record!.cells[f.id] as Attachment[]) : []).some(
      (a) => a?.id === fileId,
    ),
  );
  if (!shown) throw missing;
}

/** Everything an element shows: a number, a chart's points, a page of a list, one record. */
export async function queryElement(
  ctx: AppContext,
  elementId: string,
  input: ElementQuery,
): Promise<ElementData> {
  const found = findElement(ctx, elementId);
  const { page, el } = found;
  const c = el.config ?? {};
  if (!["number", "chart", "list", "kanban", "detail"].includes(el.type))
    throw badRequest("That part of the app has no data");
  const tableId = requireTableId(ctx, found);
  const { open } = ctx;
  const fields = tableFields(open.schema, tableId);
  const scope = { createdBy: ctx.ownerId };

  if (el.type === "detail") {
    if (input.recordId === undefined) return { kind: "record", record: null };
    const id = await requireRecord(ctx, found, input.recordId);
    return { kind: "record", record: await readRecord(ctx, found, tableId, id) };
  }

  const filter = viewOf(ctx, el)?.filter ?? null;
  const extraFilter = controlsFilter(ctx, page, tableId, input.controls);

  if (el.type === "number" || el.type === "chart") {
    const group =
      el.type === "chart" ? (fields.find((f) => f.id === c.groupFieldId) ?? null) : null;
    const value = fields.find((f) => f.id === c.valueFieldId) ?? null;
    if (el.type === "chart" && !group) return { kind: "points", points: [] };
    const dated = !!group && operatorKind(group) === "date";
    const points: ChartPointDTO[] = await groupAggregate(open, {
      tableId,
      filter,
      extraFilter,
      groupFieldId: group?.id ?? null,
      fn: value ? (c.fn ?? "count") : "count",
      valueFieldId: value?.id ?? null,
      limit: 30,
      bucket: dated ? (c.bucket ?? null) : null,
      cumulative: dated && !!c.cumulative,
      ...scope,
    });
    // Charts grouped by a person are labelled with names; ids stay on the server.
    if (group && ["user", "created_by", "modified_by"].includes(group.type)) {
      const members = await memberNames(ctx, [group]);
      for (const p of points)
        if (p.key !== null && p.key !== undefined && p.key !== "")
          p.key = members.get(String(p.key))?.name ?? "Someone";
    }
    return { kind: "points", points };
  }

  const shown = exposedFields(ctx.def, open.schema, page, el);
  const shownIds = new Set(shown.map((f) => f.id));
  const viewSorts: SortSpec[] = c.sorts?.length ? c.sorts : (viewOf(ctx, el)?.sorts ?? []);
  const list = el.type === "list";
  const sortable = list && c.sortable !== false;
  const sorts =
    sortable && input.sort && shownIds.has(input.sort.fieldId)
      ? [{ fieldId: input.sort.fieldId, dir: input.sort.dir }]
      : viewSorts.filter((s) => fields.some((f) => f.id === s.fieldId));
  const pageSize = list ? clampPageSize(c.pageSize) : 200;
  const offset = list ? Math.max(0, Math.min(1_000_000, Math.floor(input.offset ?? 0))) : 0;
  const search = list && c.searchable !== false ? input.search?.trim().slice(0, 200) : undefined;
  const res = await queryRecords(open, {
    tableId,
    filter,
    extraFilter,
    sorts,
    search: search || undefined,
    // Search reads only the columns on screen, so it cannot be used to probe hidden fields.
    searchFieldIds: [...shownIds],
    fieldIds: [...shownIds],
    offset,
    limit: pageSize,
    withTotal: true,
    withGroups: false,
    ...scope,
  });
  const members = await memberNames(ctx, shown);
  return {
    kind: "records",
    records: res.records.map((r) => publicRecord(ctx, r, shown, members)),
    total: Math.max(0, res.total),
    offset,
    pageSize,
  };
}

const VIEW_ONLY = "This app is view only";

/** A form element, or a button that opens a form: one record created from its answers. */
export async function submitElement(
  ctx: AppContext,
  elementId: string,
  answers: Record<string, unknown>,
): Promise<{ recordId: number | null; errors?: Record<string, string>; thankYou: string }> {
  const found = findElement(ctx, elementId);
  const c = found.el.config ?? {};
  const isForm = found.el.type === "form" || (found.el.type === "button" && c.action === "form");
  const form = isForm ? ctx.def.forms[c.formId ?? ""] : undefined;
  if (!form) throw notFound("That form is not part of this app");
  if (!ctx.can.submit) throw forbidden(VIEW_ONLY);
  if (!ctx.open.schema.tables.some((t) => t.id === form.tableId))
    throw notFound("That form is not part of this app");
  if (!form.config.accepting) throw badRequest("This form is no longer accepting responses");
  if (form.config.requireLogin && !ctx.viewer.member)
    throw forbidden("Only workspace members can use this form");
  const fields = tableFields(ctx.open.schema, form.tableId);
  const publicForm = toPublicForm(form.config, fields);
  // An app's form does not add a record with nothing in it.
  const filled = publicForm.fields.some((q) => !isEmptyValue(answers?.[q.fieldId]));
  if (!filled)
    return {
      recordId: null,
      errors: { _form: "Fill in at least one field before sending." },
      thankYou: publicForm.thankYou,
    };
  const result = await createFromForm(ctx.open, {
    formId: c.formId!,
    tableId: form.tableId,
    form: publicForm,
    answers,
    userId: ctx.viewer.userId,
  });
  return { ...result, thankYou: publicForm.thankYou };
}

/** A detail element's inline edit: only the fields the element marks editable. */
export async function updateViaElement(
  ctx: AppContext,
  elementId: string,
  recordId: number,
  cells: Record<string, unknown>,
): Promise<PublicRecord | null> {
  const found = findElement(ctx, elementId);
  if (found.el.type !== "detail") throw badRequest("That part of the app cannot be edited");
  if (!ctx.can.edit) throw forbidden(VIEW_ONLY);
  const tableId = requireTableId(ctx, found);
  const allowed = new Set(
    editableFields(found.el, tableFields(ctx.open.schema, tableId)).map((f) => f.id),
  );
  const keys = Object.keys(cells ?? {});
  if (!keys.length) throw badRequest("Nothing to change");
  for (const key of keys)
    if (!allowed.has(key)) throw forbidden("That field cannot be changed in this app");
  const id = await requireRecord(ctx, found, recordId);
  await updateAndEmit(ctx.open, tableId, [{ id, cells }]);
  return readRecord(ctx, found, tableId, id);
}

export type PressResult = { ok: true; deleted?: boolean; message?: string };

/** A button's server-side action: set fixed values, delete, or start an automation. */
export async function pressButton(
  ctx: AppContext,
  elementId: string,
  recordId: number | undefined,
): Promise<PressResult> {
  const found = findElement(ctx, elementId);
  const { el } = found;
  const c = el.config ?? {};
  if (el.type !== "button") throw badRequest("That is not a button");
  const action = c.action ?? "automation";
  if (action === "form" || action === "page" || action === "url")
    throw badRequest("That button has nothing to run");
  if (!ctx.can.edit) throw forbidden(VIEW_ONLY);
  const { open } = ctx;
  const tableId = recordTableId(found.page, el);

  if (action === "update" || action === "delete") {
    if (!tableId) throw notFound("That button is not set up");
    const id = await requireRecord(ctx, found, recordId);
    if (action === "delete") {
      await bulkDelete(open, tableId, { ids: [id] });
      return { ok: true, deleted: true };
    }
    // The values written are the ones stored with the button, never anything from the request.
    const values = actionValues(el, tableFields(open.schema, tableId));
    if (!Object.keys(values).length) throw badRequest("That button is not set up");
    await updateAndEmit(open, tableId, [{ id, cells: values }]);
    return { ok: true };
  }

  if (!c.automationId) throw notFound("That button is not set up");
  const row = await getAutomation(open, c.automationId).catch(() => null);
  if (!row) throw notFound("The automation behind this button no longer exists");
  if (!row.enabled) throw badRequest("The automation behind this button is turned off");
  const trigger = JSON.parse(row.trigger) as Trigger;
  const base = { baseId: open.base.id, automationId: row.id, depth: 0 };
  if (trigger.type === "button") {
    if (!tableId || tableId !== trigger.tableId)
      throw badRequest("This button needs a record from the automation's table");
    const id = await requireRecord(ctx, found, recordId);
    await dispatchRun({
      ...base,
      trigger: { kind: "button", tableId, recordId: id, actorId: ctx.viewer.userId },
    });
    return { ok: true };
  }
  if (trigger.type === "schedule") {
    await dispatchRun({ ...base, trigger: { kind: "schedule", at: nowIso() } });
    return { ok: true };
  }
  if (trigger.type === "webhook") {
    // The record is passed along only when the button has one and the visitor may see it.
    const id =
      tableId && recordId !== undefined && (await reachable(ctx, found, Number(recordId)))
        ? Number(recordId)
        : null;
    await dispatchRun({
      ...base,
      trigger: {
        kind: "webhook",
        body: { source: "app", app: ctx.def.name, record_id: id },
        query: {},
        receivedAt: nowIso(),
      },
    });
    return { ok: true };
  }
  throw badRequest("That automation is started by a record change, not by a button");
}
