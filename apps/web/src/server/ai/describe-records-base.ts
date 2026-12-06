import { parseAiBool, parseAiNumber } from "@/ai/coerce";
import { foldName } from "@/ai/fold";
import { type BaseField, type BaseTable, TEXT_TYPES } from "@/bases/types";
import {
  ValueError,
  coerceForStorage,
  formatNumberValue,
  normaliseDate,
  parseNumberText,
} from "@/bases/values";
import type { SessionUser } from "../auth/session";
import { createAndEmit } from "../bases/mutations";
import { queryRecords } from "../bases/records";
import type { OpenBase } from "../bases/registry";
import { fieldsOf } from "../bases/schema";
import type { WorkspaceRole } from "../db/schema";
import { peopleIndex, relationTokens, resolvePeople } from "./agent/tools/schema";
import type {
  CheckedRecord,
  DraftCell,
  FieldSpec,
  RecordInput,
  RecordValue,
  TargetAdapter,
} from "./describe-records";
import { readDateRange, showDate } from "./describe-records";

/**
 * The bases side of “describe records”. Values are read with the base's own parsing and checked
 * with `coerceForStorage`, the validation every record write goes through, so what a proposal
 * holds is what a pasted or typed cell would have become: a select takes an existing option and
 * never a new one, people are looked up among the workspace's members, links are found by the
 * linked table's primary value. Computed fields and attachments are refused. Records are made
 * with `createAndEmit`, the call the records API makes, so validation, formulas, live updates
 * and base automations behave as they do for a record someone added.
 */

const WRITABLE = new Set<BaseField["type"]>([
  "text",
  "long_text",
  "number",
  "currency",
  "percent",
  "checkbox",
  "single_select",
  "multi_select",
  "date",
  "email",
  "url",
  "phone",
  "rating",
  "user",
  "link",
]);

const MAX_FIELDS = 40;
const MAX_OPTIONS = 40;
const MAX_LINKS = 20;

const quote = (text: string) => `“${text.length > 40 ? `${text.slice(0, 38)}…` : text}”`;
const textOf = (raw: RecordValue): string =>
  (Array.isArray(raw) ? raw.join(", ") : String(raw)).trim();
const namesOf = (raw: RecordValue, split: boolean): string[] =>
  (Array.isArray(raw) ? raw : split && typeof raw === "string" ? raw.split(/[,;]/) : [textOf(raw)])
    .map((s) => s.trim())
    .filter(Boolean);

type Made = { write: unknown; value: RecordValue; text: string };

export async function baseAdapter(input: {
  user: SessionUser;
  role: WorkspaceRole;
  workspaceId: string;
  open: OpenBase;
  table: BaseTable;
}): Promise<TargetAdapter | null> {
  const { open, table } = input;
  const all = fieldsOf(open.schema, table.id);
  const found = all.find((f) => f.id === table.primaryFieldId);
  if (!found) return null;
  const primary: BaseField = found;
  const tableOf = (id: unknown) => open.schema.tables.find((t) => t.id === id);

  // A link is offered only when its table exists and can be matched by its primary value.
  const linkTarget = (f: BaseField) => {
    const target = tableOf(f.config.tableId);
    const key = target
      ? fieldsOf(open.schema, target.id).find((x) => x.id === target.primaryFieldId)
      : null;
    return target && key && TEXT_TYPES.has(key.type) ? { target, key } : null;
  };
  const editable = [
    primary,
    ...all.filter(
      (f) => f.id !== primary.id && WRITABLE.has(f.type) && (f.type !== "link" || linkTarget(f)),
    ),
  ].slice(0, MAX_FIELDS);
  const people = editable.some((f) => f.type === "user")
    ? await peopleIndex({
        workspaceId: input.workspaceId,
        actor: { user: input.user, role: input.role },
      })
    : undefined;
  const memberById = new Map((people?.members ?? []).map((m) => [m.id, m]));

  const options = (f: BaseField) =>
    (f.config.options ?? [])
      .slice(0, MAX_OPTIONS)
      .map((o) => JSON.stringify(o.name))
      .join(", ") || "(none yet)";

  const hint = (f: BaseField): string => {
    if (f.id === primary.id) return "a short name for the record";
    switch (f.type) {
      case "number":
      case "currency":
        return "a plain number";
      case "percent":
        return "text with a % sign, like “12%”";
      case "rating":
        return `a whole number from 0 to ${f.config.max ?? 5}`;
      case "checkbox":
        return "true or false";
      case "single_select":
        return `one of ${options(f)}`;
      case "multi_select":
        return `a list of any of ${options(f)}`;
      case "date":
        return "YYYY-MM-DD";
      case "email":
        return "an email address";
      case "url":
        return "a web address";
      case "phone":
        return "a phone number";
      case "user":
        return `names as written; “me” for the person asking${f.config.multiple ? "" : "; one person"}`;
      case "link":
        return `titles of existing records in ${JSON.stringify(linkTarget(f)?.target.name ?? "another table")}`;
      case "long_text":
        return "text, which may run to several lines";
      default:
        return "text";
    }
  };

  const fields: FieldSpec[] = editable.map((f) => ({
    name: f.name,
    type: f.type,
    primary: f.id === primary.id || undefined,
    hint: hint(f),
  }));

  const refusal = (name: string): string | null => {
    const found = all.find((f) => foldName(f.name) === foldName(name));
    if (!found || editable.some((f) => f.id === found.id)) return null;
    return found.type === "attachment"
      ? `${quote(found.name)} holds files, which can’t be added from a description.`
      : found.type === "link"
        ? `${quote(found.name)} can’t be linked from a description.`
        : `${quote(found.name)} is worked out by the table, so it can’t be set.`;
  };

  /** Records of `target` whose primary value is each token (ignoring case). */
  async function findLinked(
    f: BaseField,
    tokens: string[],
  ): Promise<{ ids: number[]; labels: string[]; problems: string[] }> {
    const found = linkTarget(f);
    if (!found) return { ids: [], labels: [], problems: [`${f.name}: can’t link to that table`] };
    const wanted = tokens.slice(0, MAX_LINKS);
    const result = await queryRecords(open, {
      tableId: found.target.id,
      filter: {
        op: "or",
        conditions: wanted.map((value) => ({ fieldId: found.key.id, operator: "is", value })),
      },
      fieldIds: [found.key.id],
      limit: 500,
      withTotal: false,
      withGroups: false,
    });
    const ids: number[] = [];
    const labels: string[] = [];
    const problems: string[] = [];
    for (const token of wanted) {
      const hits = result.records.filter(
        (r) => foldName(String(r.cells[found.key.id] ?? "")) === foldName(token),
      );
      if (hits.length === 1) {
        if (!ids.includes(hits[0]!.id)) {
          ids.push(hits[0]!.id);
          labels.push(String(hits[0]!.cells[found.key.id] ?? token));
        }
      } else if (hits.length > 1)
        problems.push(
          `${f.name}: more than one record in ${quote(found.target.name)} is called ${quote(token)}`,
        );
      else
        problems.push(`${f.name}: no record called ${quote(token)} in ${quote(found.target.name)}`);
    }
    return { ids, labels, problems };
  }

  async function make(f: BaseField, raw: RecordValue, problems: string[]): Promise<Made | null> {
    const fail = (why: string): null => {
      problems.push(`${f.name}: ${why}`);
      return null;
    };
    // Whatever the type's own storage rules say about the final value.
    const storable = (value: unknown): boolean => {
      try {
        coerceForStorage(f, value);
        return true;
      } catch (error) {
        if (error instanceof ValueError) return !!fail(error.message.replace(`${f.name}: `, ""));
        throw error;
      }
    };
    switch (f.type) {
      case "text":
      case "long_text":
      case "phone":
      case "email":
      case "url": {
        const text = f.type === "long_text" ? textOf(raw) : textOf(raw).replace(/\s*\n\s*/g, " ");
        if (!text) return null;
        return storable(text) ? { write: text, value: text, text } : null;
      }
      case "number":
      case "currency": {
        const n = Array.isArray(raw) ? undefined : parseAiNumber(raw);
        if (n === undefined) return fail(`couldn’t read ${quote(textOf(raw))} as a number`);
        return storable(n) ? { write: n, value: n, text: formatNumberValue(f, n) } : null;
      }
      case "percent": {
        const n = Array.isArray(raw) ? null : parseNumberText(String(raw), true);
        if (n === null) return fail(`couldn’t read ${quote(textOf(raw))} as a percentage`);
        const shown = formatNumberValue(f, n);
        return storable(n)
          ? { write: n, value: `${Math.round(n * 1e8) / 1e6}%`, text: shown }
          : null;
      }
      case "rating": {
        const n = Array.isArray(raw) ? undefined : parseAiNumber(raw);
        const max = f.config.max ?? 5;
        if (n === undefined || !Number.isInteger(n) || n < 0 || n > max)
          return fail(`needs a whole number from 0 to ${max}`);
        return { write: n, value: n, text: `${n}/${max}` };
      }
      case "checkbox": {
        const checked = Array.isArray(raw) ? undefined : parseAiBool(raw);
        if (checked === undefined) return fail(`couldn’t read ${quote(textOf(raw))} as yes or no`);
        return { write: checked, value: checked, text: checked ? "Yes" : "No" };
      }
      case "single_select": {
        const wanted = namesOf(raw, false)[0] ?? "";
        const found = (f.config.options ?? []).find((o) => foldName(o.name) === foldName(wanted));
        if (!found)
          return fail(
            `${quote(wanted)} isn’t one of its options (${(f.config.options ?? [])
              .slice(0, 6)
              .map((o) => o.name)
              .join(", ")})`,
          );
        return { write: found.id, value: found.name, text: found.name };
      }
      case "multi_select": {
        const ids: string[] = [];
        const names: string[] = [];
        const missing: string[] = [];
        for (const wanted of namesOf(raw, true)) {
          const found = (f.config.options ?? []).find((o) => foldName(o.name) === foldName(wanted));
          if (!found) missing.push(wanted);
          else if (!ids.includes(found.id)) {
            ids.push(found.id);
            names.push(found.name);
          }
        }
        if (missing.length)
          problems.push(`${f.name}: no option called ${missing.slice(0, 3).map(quote).join(", ")}`);
        return ids.length ? { write: ids, value: names, text: names.join(", ") } : null;
      }
      case "date": {
        const range = readDateRange(raw);
        if (!range) return fail(`couldn’t read ${quote(textOf(raw))} as a date`);
        if (range.end) problems.push(`${f.name}: holds one date, so only the start was kept`);
        const stored = normaliseDate(range.start, !!f.config.includeTime);
        return stored && storable(stored)
          ? { write: stored, value: range.start, text: showDate(range.start) }
          : null;
      }
      case "user": {
        if (!people) return fail("can’t look up people here");
        const found = resolvePeople(people, textOf(raw));
        problems.push(...found.problems.map((p) => `${f.name}: ${p}`));
        let ids = found.ids;
        if (!f.config.multiple && ids.length > 1) {
          problems.push(`${f.name}: holds one person, so only the first was kept`);
          ids = ids.slice(0, 1);
        }
        if (!ids.length) return null;
        return {
          write: ids,
          value: ids.map((id) =>
            id === people.actorId ? "me" : `@${memberById.get(id)?.username ?? id}`,
          ),
          text: ids
            .map((id) => memberById.get(id)?.name ?? memberById.get(id)?.username ?? id)
            .join(", "),
        };
      }
      case "link": {
        const tokens = relationTokens(raw);
        if (!tokens.length) return null;
        const found = await findLinked(f, tokens);
        problems.push(...found.problems);
        return found.ids.length
          ? { write: found.ids, value: found.labels, text: found.labels.join(", ") }
          : null;
      }
      default:
        return null;
    }
  }

  async function check(record: RecordInput): Promise<CheckedRecord> {
    const problems: string[] = [];
    const write: Record<string, unknown> = {};
    const canonical: RecordInput = {};
    const cells: DraftCell[] = [];
    let title = "";
    for (const f of editable) {
      const raw = record[f.name];
      if (raw === undefined) continue;
      const made = await make(f, raw, problems);
      if (!made) continue;
      write[f.id] = made.write;
      canonical[f.name] = made.value;
      if (f.id === primary.id) title = made.text.replace(/\s+/g, " ").trim();
      else cells.push({ field: f.name, text: made.text });
    }
    if (!title) problems.push(`No ${quote(primary.name)} given.`);
    return {
      values: canonical,
      title,
      cells,
      problems: [...new Set(problems)].slice(0, 12),
      write: title ? write : null,
    };
  }

  async function create(
    records: CheckedRecord[],
    options: { quiet?: boolean } = {},
  ): Promise<(string | number | null)[]> {
    const made = await createAndEmit(
      open,
      table.id,
      records.map((r) => r.write as Record<string, unknown>),
      // Automations still run; only the live update is left to the caller.
      { silent: !!options.quiet },
    );
    return records.map((_, i) => made[i]?.id ?? null);
  }

  return {
    kind: "base",
    tableName: table.name,
    primaryName: primary.name,
    fields,
    refusal,
    check,
    create,
  };
}
