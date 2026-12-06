import { parseAiBool, parseAiNumber } from "@/ai/coerce";
import { foldName } from "@/ai/fold";
import { propertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import type { SessionUser } from "../auth/session";
import { all } from "../db/client";
import { loadProperties } from "../db/queries/database";
import { createRow } from "../db/queries/row-writes";
import type { WorkspaceRole } from "../db/schema";
import { resolvePagePermission } from "../permissions";
import {
  type PeopleIndex,
  peopleFor,
  relationTokens,
  resolveRelationCells,
  valuesFromText,
} from "./agent/tools/schema";
import type { ToolContext } from "./agent/types";
import type { ResolvedAi } from "./config";
import type {
  CheckedRecord,
  DraftCell,
  FieldSpec,
  RecordInput,
  RecordValue,
  TargetAdapter,
} from "./describe-records";
import { readDateRange, showDate, showNumber } from "./describe-records";

/**
 * The database side of “describe records”. A proposed row is checked with the same helpers the
 * agent's row tools use (`valuesFromText`, the people resolver, the relation resolver), plus the
 * stricter reading autofill applies to a model's values: a select takes an existing option and
 * never a new one, a number or date that can't be read is left out, not guessed. Rows are made
 * with `createRow`, the call the rows API makes, so automations, recompute, live updates and
 * assignment notifications behave as they do for a row someone typed.
 */

const WRITABLE = new Set<PropertyTypeId>([
  "title",
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "person",
  "checkbox",
  "url",
  "email",
  "phone",
  "relation",
]);

const MAX_FIELDS = 40;
const MAX_OPTIONS = 40;
const MAX_TITLE = 300;

const quote = (text: string) => `“${text.length > 40 ? `${text.slice(0, 38)}…` : text}”`;

/** A list of names from what the model gave: an array as is, a string split at commas. */
function namesOf(raw: RecordValue, split: boolean): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? split
        ? raw.split(/[,;]/)
        : [raw]
      : [String(raw)];
  return list.map((s) => s.trim()).filter(Boolean);
}

const textOf = (raw: RecordValue): string =>
  (Array.isArray(raw) ? raw.join(", ") : String(raw)).trim();

type Staged = { value: RecordValue; text: string };

export async function databaseAdapter(input: {
  ai: ResolvedAi;
  user: SessionUser;
  role: WorkspaceRole;
  workspaceId: string;
  databaseId: string;
  title: string;
  signal?: AbortSignal;
}): Promise<TargetAdapter> {
  const { databaseId } = input;
  const props = await loadProperties(databaseId);
  const propMap = new Map(props.map((p) => [p.id, p]));

  // Relations are offered only into databases the person can open, and named by their title.
  const targets = new Map<string, string>();
  for (const p of props) {
    const target = p.type === "relation" ? p.config?.targetDatabaseId : null;
    if (typeof target !== "string" || !target || targets.has(target)) continue;
    if ((await resolvePagePermission(input.user, target)) === "none") continue;
    const row = (
      await all<{ title: string | null }>("SELECT title FROM pages WHERE id = ? AND archived = 0", [
        target,
      ])
    )[0];
    if (row) targets.set(target, row.title || "Untitled");
  }
  const editable = props
    .filter((p) => WRITABLE.has(p.type))
    .filter((p) => p.type !== "relation" || targets.has(String(p.config?.targetDatabaseId)))
    .sort(
      (a, b) =>
        Number(b.type === "title") - Number(a.type === "title") || a.sortIndex - b.sortIndex,
    )
    .slice(0, MAX_FIELDS);
  const titleProp = editable.find((p) => p.type === "title");
  const primaryName = titleProp?.name ?? "Name";

  const toolCtx: ToolContext = {
    ai: input.ai,
    actor: { user: input.user, role: input.role },
    workspaceId: input.workspaceId,
    runId: "describe-records",
    agentId: null,
    pageId: null,
    scope: null,
    depth: 0,
    signal: input.signal ?? new AbortController().signal,
    emit: () => {},
    addUsage: () => {},
  };
  const people: PeopleIndex | undefined = await peopleFor(editable, toolCtx);
  const memberById = new Map((people?.members ?? []).map((m) => [m.id, m]));

  const options = (p: PropertyDTO) =>
    (p.options ?? [])
      .slice(0, MAX_OPTIONS)
      .map((o) => JSON.stringify(o.name))
      .join(", ") || "(none yet)";

  const hint = (p: PropertyDTO): string => {
    switch (p.type) {
      case "title":
        return "a short name for the record";
      case "number":
        return "a plain number";
      case "select":
      case "status":
        return `one of ${options(p)}`;
      case "multi_select":
        return `a list of any of ${options(p)}`;
      case "date":
        return "YYYY-MM-DD, or “YYYY-MM-DD to YYYY-MM-DD” for a range";
      case "person":
        return "names as written; “me” for the person asking";
      case "checkbox":
        return "true or false";
      case "url":
        return "a web address";
      case "email":
        return "an email address";
      case "phone":
        return "a phone number";
      case "relation":
        return `titles of existing records in ${JSON.stringify(targets.get(String(p.config?.targetDatabaseId)) ?? "another database")}${p.config?.limit === "single" ? "; one at most" : ""}`;
      default:
        return "text";
    }
  };

  const fields: FieldSpec[] = editable.map((p) => ({
    name: p.name,
    type: p.type,
    primary: p.type === "title" || undefined,
    hint: hint(p),
  }));

  const refusal = (name: string): string | null => {
    const key = foldName(name);
    const found = props.find((p) => foldName(p.name) === key);
    if (!found) return null;
    return propertyType(found.type).isComputed || found.type === "files" || found.type === "button"
      ? `${quote(found.name)} is filled in by the database, so it can’t be set.`
      : `${quote(found.name)} can’t be set from a description.`;
  };

  async function check(record: RecordInput): Promise<CheckedRecord> {
    const problems: string[] = [];
    const staged = new Map<string, Staged>();
    const feed: Record<string, unknown> = {};
    const direct: Record<string, unknown> = {};
    const bad = (p: PropertyDTO, why: string) => problems.push(`${p.name}: ${why}`);

    for (const p of editable) {
      const raw = record[p.name];
      if (raw === undefined) continue;
      switch (p.type) {
        case "title":
        case "text": {
          const text = textOf(raw).slice(0, p.type === "title" ? MAX_TITLE : 2000);
          if (text) {
            feed[p.name] = text;
            staged.set(p.id, { value: text, text });
          }
          break;
        }
        case "number": {
          const n = Array.isArray(raw) ? undefined : parseAiNumber(raw);
          if (n === undefined) bad(p, `couldn’t read ${quote(textOf(raw))} as a number`);
          else {
            feed[p.name] = String(n);
            staged.set(p.id, { value: n, text: showNumber(n) });
          }
          break;
        }
        case "checkbox": {
          const checked = Array.isArray(raw) ? undefined : parseAiBool(raw);
          if (checked === undefined) bad(p, `couldn’t read ${quote(textOf(raw))} as yes or no`);
          else {
            feed[p.name] = String(checked);
            staged.set(p.id, { value: checked, text: checked ? "Yes" : "No" });
          }
          break;
        }
        case "select":
        case "status": {
          const wanted = namesOf(raw, false)[0] ?? "";
          const found = (p.options ?? []).find((o) => foldName(o.name) === foldName(wanted));
          if (!found) {
            bad(
              p,
              `${quote(wanted)} isn’t one of its options (${(p.options ?? [])
                .slice(0, 6)
                .map((o) => o.name)
                .join(", ")})`,
            );
          } else {
            direct[p.id] = found.id;
            staged.set(p.id, { value: found.name, text: found.name });
          }
          break;
        }
        case "multi_select": {
          const ids: string[] = [];
          const names: string[] = [];
          const missing: string[] = [];
          for (const wanted of namesOf(raw, true)) {
            const found = (p.options ?? []).find((o) => foldName(o.name) === foldName(wanted));
            if (!found) missing.push(wanted);
            else if (!ids.includes(found.id)) {
              ids.push(found.id);
              names.push(found.name);
            }
          }
          if (missing.length)
            bad(p, `no option called ${missing.slice(0, 3).map(quote).join(", ")}`);
          if (ids.length) {
            direct[p.id] = ids;
            staged.set(p.id, { value: names, text: names.join(", ") });
          }
          break;
        }
        case "date": {
          const range = readDateRange(raw);
          if (!range) bad(p, `couldn’t read ${quote(textOf(raw))} as a date`);
          else {
            feed[p.name] = range.end ? `${range.start} -> ${range.end}` : range.start;
            staged.set(p.id, {
              value: range.end ? `${range.start} to ${range.end}` : range.start,
              text: range.end
                ? `${showDate(range.start)} → ${showDate(range.end)}`
                : showDate(range.start),
            });
          }
          break;
        }
        case "url":
        case "email":
        case "phone": {
          let text = textOf(raw);
          if (p.type === "url" && /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text))
            text = `https://${text}`;
          const checked = propertyType(p.type).validate(text, p.config);
          if (!text) break;
          if (!checked.ok) bad(p, `${quote(text)} doesn’t look right`);
          else {
            feed[p.name] = text;
            staged.set(p.id, { value: text, text });
          }
          break;
        }
        case "person":
          feed[p.name] = textOf(raw);
          break;
        case "relation":
          feed[p.name] = relationTokens(raw);
          break;
      }
    }

    const parsed = valuesFromText(editable, feed, people);
    problems.push(...parsed.problems);
    const linked = parsed.relations.length
      ? await resolveRelationCells(toolCtx, parsed.relations, { databaseId, props: propMap })
      : { values: {}, problems: [] as string[] };
    problems.push(...linked.problems);
    const values: Record<string, unknown> = { ...parsed.values, ...direct, ...linked.values };

    // A title the model gave, as the row will carry it.
    const title = (parsed.title ?? "").replace(/\s+/g, " ").trim();
    const canonical: RecordInput = {};
    const cells: DraftCell[] = [];
    if (title && titleProp) canonical[titleProp.name] = title;
    else if (title) canonical[primaryName] = title;

    for (const p of editable) {
      if (p.type === "title") continue;
      const made = values[p.id];
      if (made === undefined) continue;
      let shown: Staged | undefined = staged.get(p.id);
      if (p.type === "person") {
        const ids = Array.isArray(made) ? (made as string[]) : [];
        if (!ids.length) continue;
        const names = ids.map((id) => {
          const m = memberById.get(id);
          return m ? (m.name ?? m.username) : id;
        });
        shown = {
          value: ids.map((id) =>
            id === people?.actorId ? "me" : `@${memberById.get(id)?.username ?? id}`,
          ),
          text: names.join(", "),
        };
      } else if (p.type === "relation") {
        const ids = Array.isArray(made) ? (made as string[]) : [];
        if (!ids.length) continue;
        const titles = await titlesOf(ids);
        shown = { value: titles, text: titles.join(", ") };
      }
      if (!shown) continue;
      canonical[p.name] = shown.value;
      cells.push({ field: p.name, text: shown.text });
    }

    if (!title) problems.push(`No ${quote(primaryName)} given.`);
    return {
      values: canonical,
      title,
      cells,
      problems: [...new Set(problems)].slice(0, 12),
      write: title ? { values, title } : null,
    };
  }

  async function titlesOf(ids: string[]): Promise<string[]> {
    const rows = await all<{ id: string; title: string | null }>(
      `SELECT id, title FROM pages WHERE id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );
    const byId = new Map(rows.map((r) => [r.id, r.title?.trim() || r.id]));
    return ids.map((id) => byId.get(id) ?? id);
  }

  async function create(
    records: CheckedRecord[],
    options: { quiet?: boolean } = {},
  ): Promise<(string | number | null)[]> {
    const out: (string | number | null)[] = [];
    let failure: unknown = null;
    for (const record of records) {
      const write = record.write as { values: Record<string, unknown>; title: string };
      try {
        const row = await createRow({
          databaseId,
          actorId: input.user.id,
          values: write.values,
          title: write.title,
          notifyAssignees: true,
          skipPublish: !!options.quiet,
        });
        out.push(row.id);
      } catch (error) {
        failure = error;
        out.push(null);
      }
    }
    if (failure && !out.some((id) => id !== null)) throw failure;
    return out;
  }

  return {
    kind: "database",
    tableName: input.title,
    primaryName,
    fields,
    refusal,
    check,
    create,
  };
}
