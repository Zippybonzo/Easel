import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO } from "@/database/types";
import { all } from "../../db/client";
import { chunked, placeholders } from "../../db/in-list";
import { loadProperties } from "../../db/queries/database";
import { loadRows } from "../../db/queries/rows";
import { createVersion, currentDetail, versionDetail } from "../../db/queries/versions";
import { filterVisiblePageIds } from "../../permissions/resolve";
import { type PageRef, inScope, pageUrl } from "../agent/tools/access";
import { agentLookup } from "../agent/tools/lookup";
import type { AgentActor, AgentScope } from "../agent/types";
import type { ResolvedAi } from "../config";
import {
  compareVersions,
  hasChanges,
  onlyFormatting,
  renderChanges,
  versionSide,
} from "../summaries";
import { cap } from "../writing";
import { accessContext } from "./mention-run";

/**
 * What changed under a watch since it last looked, as text an agent can act on.
 *
 * It is built for one person: the agent’s creator, who is who the run acts as. Nothing is in it
 * that they could not open, that the workspace keeps AI out of, or that falls outside the
 * agent’s own scope; what fails a check is left out as if it had not changed, never named or
 * counted. Changes an agent made (the `ai_actions` log) are left out too, so an agent is never
 * told about its own work, or another agent’s.
 *
 *   - A page is compared block by block between the version saved at or before the last look and
 *     now (`compareVersions` and `renderChanges`, as “Summarise changes” does), title changes
 *     included. A page that only changed in formatting is dropped before anything is sent to a
 *     model.
 *   - A row is described by its property changes from the per-property history (“Status: In
 *     progress → Blocked”), by its first values when it is new, and by being moved to Trash.
 *   - Each entry says who made the change and when.
 *
 * Cost: finding changes is one indexed read of the pages that were edited or trashed since the
 * last look, narrowed in SQL to the watch’s targets, plus one read of the property history for
 * the rows among them. Diffs are made for at most `MAX_DIFFS` pages, and the whole digest is cut
 * at `DIGEST_CHARS`, saying how much was left out.
 */

export type WatchTargets = { pageIds: string[]; databaseIds: string[]; teamspaceIds: string[] };

/** The whole digest, in characters (about 3,000 tokens). */
export const DIGEST_CHARS = 12_000;
/** One entry, in characters. */
export const ENTRY_CHARS = 1_500;
/** Entries listed before the rest are only counted. */
export const MAX_ENTRIES = 40;
/** Pages whose versions are loaded and compared. */
export const MAX_DIFFS = 25;
/** Pages looked at per look; a burst bigger than this is a bulk edit, not something to read. */
const MAX_CANDIDATES = 300;
const MAX_PROPERTY_CHANGES = 12;
const MAX_NEW_ROW_VALUES = 6;
/** How long before an action was logged an agent’s run may have been editing. */
const AGENT_LEAD_MS = 5 * 60_000;
const AGENT_LAG_MS = 60_000;

type PageRow = {
  id: string;
  title: string | null;
  kind: string;
  parent_id: string | null;
  parent_type: string;
  database_id: string | null;
  teamspace_id: string | null;
  archived: number;
  archived_at: string | null;
  archived_by: string | null;
  created_by: string | null;
  created_at: string;
  last_edited_by: string | null;
  last_edited_at: string | null;
};

const COLUMNS = `p.id, p.title, p.kind, p.parent_id, p.parent_type, p.database_id, p.teamspace_id,
  p.archived, p.archived_at, p.archived_by, p.created_by, p.created_at, p.last_edited_by, p.last_edited_at`;

export type WatchDigest = {
  /** The digest as the agent reads it (not yet fenced). Empty when nothing worth reading changed. */
  text: string;
  /** Changes that passed every check, and how many of them are in `text`. */
  total: number;
  shown: number;
  /** The newest change in it, to tell whether the edits have gone quiet. */
  lastChangeAt: string | null;
  /** People behind the changes, and the pages each is behind: who `mayMessage: "involved"` may reach. */
  involved: Map<string, string[]>;
  /** Pages whose versions were compared: save them as the starting point of the next look. */
  compared: string[];
};

const EMPTY: WatchDigest = {
  text: "",
  total: 0,
  shown: 0,
  lastChangeAt: null,
  involved: new Map(),
  compared: [],
};

export const watchTargetsEmpty = (t: WatchTargets) =>
  !t.pageIds.length && !t.databaseIds.length && !t.teamspaceIds.length;

/** SQL that picks the pages under a watch’s targets (the page itself and everything beneath it). */
function targetSql(
  workspaceId: string,
  t: WatchTargets,
): { cte: string; cteParams: unknown[]; cond: string; params: unknown[] } | null {
  const parts: string[] = [];
  const params: unknown[] = [];
  let cte = "";
  const cteParams: unknown[] = [];
  if (t.pageIds.length) {
    cte = `WITH RECURSIVE tree(id) AS (
      SELECT id FROM pages WHERE workspace_id = ? AND id IN (${placeholders(t.pageIds)})
      UNION
      SELECT p.id FROM pages p JOIN tree ON p.parent_id = tree.id
       WHERE p.workspace_id = ? AND p.parent_type IN ('page', 'database')
    ) `;
    cteParams.push(workspaceId, ...t.pageIds, workspaceId);
    parts.push("p.id IN (SELECT id FROM tree)");
  }
  if (t.databaseIds.length) {
    parts.push(
      `(p.database_id IN (${placeholders(t.databaseIds)}) OR p.id IN (${placeholders(t.databaseIds)}))`,
    );
    params.push(...t.databaseIds, ...t.databaseIds);
  }
  if (t.teamspaceIds.length) {
    parts.push(`p.teamspace_id IN (${placeholders(t.teamspaceIds)})`);
    params.push(...t.teamspaceIds);
  }
  return parts.length ? { cte, cteParams, cond: `(${parts.join(" OR ")})`, params } : null;
}

/**
 * When the newest change under the targets happened, for deciding whether the edits have
 * settled. One cheap read; no permission checks (it says nothing about what changed).
 */
export async function latestChangeAt(
  workspaceId: string,
  targets: WatchTargets,
  since: string,
): Promise<string | null> {
  const t = targetSql(workspaceId, targets);
  if (!t) return null;
  const [row] = await all<{ at: string | null }>(
    `${t.cte}SELECT MAX(MAX(COALESCE(p.last_edited_at, p.created_at)), COALESCE(MAX(p.archived_at), '')) AS at
       FROM pages p
      WHERE p.workspace_id = ? AND p.deleted_permanently_at IS NULL
        AND (p.last_edited_at > ? OR p.created_at > ? OR p.archived_at > ?) AND ${t.cond}`,
    [...t.cteParams, workspaceId, since, since, since, ...t.params],
  );
  return row?.at || null;
}

type Window = { from: number; to: number };

/**
 * The stretches of time in which an agent was writing to each page or database: from the start
 * of the run that logged the write (or a few minutes before the log entry, when the run is not
 * on record) to just after it. An edit made inside one of them is the agent’s.
 */
async function agentWindows(
  workspaceId: string,
  since: string,
  targetIds: string[],
): Promise<Map<string, Window[]>> {
  const out = new Map<string, Window[]>();
  for (const slice of chunked([...new Set(targetIds)], 80)) {
    const found = await all<{
      target_id: string;
      created_at: string;
      started_at: string | null;
    }>(
      `SELECT a.target_id, a.created_at, r.started_at FROM ai_actions a
         LEFT JOIN ai_runs r ON r.id = a.run_id
        WHERE a.workspace_id = ? AND a.kind = 'write' AND a.created_at >= ?
          AND a.target_id IN (${placeholders(slice)})`,
      [workspaceId, since, ...slice],
    );
    for (const a of found) {
      const logged = Date.parse(a.created_at);
      const list = out.get(a.target_id) ?? [];
      list.push({
        from: a.started_at ? Date.parse(a.started_at) : logged - AGENT_LEAD_MS,
        to: logged + AGENT_LAG_MS,
      });
      out.set(a.target_id, list);
    }
  }
  return out;
}

const within = (windows: Window[] | undefined, at: string | null) => {
  if (!windows?.length || !at) return false;
  const t = Date.parse(at);
  return windows.some((w) => t >= w.from && t <= w.to);
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const quoted = (text: string, max = 120) => `“${cap(oneLine(text), max)}”`;
const stamp = (at: string) => `${at.slice(0, 16).replace("T", " ")} UTC`;

/** Cuts text to whole lines within `max`, saying how many lines were left out. */
function capLines(text: string, max: number): string {
  if (text.length <= max) return text;
  const lines = text.split("\n");
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 > max) break;
    kept.push(line);
    used += line.length + 1;
  }
  const left = lines.length - kept.length;
  return `${kept.join("\n")}\n(${left} more ${left === 1 ? "line" : "lines"} not shown)`;
}

type Entry = {
  id: string;
  at: string;
  head: string;
  body: string;
  /** Who made the change. */
  actors: Set<string>;
  /** Who else the change is about: the row’s assignees and the page’s creator. */
  about: Set<string>;
};

const SKIPPED_TYPES = new Set([
  "formula",
  "rollup",
  "button",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
  "unique_id",
  "verification",
]);

type History = {
  page_id: string;
  property_id: string;
  old_value_json: string | null;
  new_value_json: string | null;
  actor_id: string | null;
  created_at: string;
};

const parse = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * Finds what changed under `targets` since `since` and writes it up. Pure reading: it saves
 * nothing (see `pinBaselines`).
 */
export async function buildDigest(input: {
  ai: ResolvedAi;
  actor: AgentActor;
  scope: AgentScope | null;
  targets: WatchTargets;
  since: string;
}): Promise<WatchDigest> {
  const { ai, actor, scope, since } = input;
  const workspaceId = ai.workspaceId;
  if (actor.role === "guest") return EMPTY;
  const t = targetSql(workspaceId, input.targets);
  if (!t) return EMPTY;

  // 1. Pages created or edited, and pages moved to Trash, since the last look.
  const edited = await all<PageRow>(
    `${t.cte}SELECT ${COLUMNS} FROM pages p
      WHERE p.workspace_id = ? AND p.archived = 0 AND p.deleted_permanently_at IS NULL
        AND (p.last_edited_at > ? OR p.created_at > ?) AND ${t.cond}
      ORDER BY COALESCE(p.last_edited_at, p.created_at) DESC LIMIT ?`,
    [...t.cteParams, workspaceId, since, since, ...t.params, MAX_CANDIDATES],
  );
  const trashedAll = await all<PageRow>(
    `${t.cte}SELECT ${COLUMNS} FROM pages p
      WHERE p.workspace_id = ? AND p.archived = 1 AND p.archived_at > ?
        AND p.deleted_permanently_at IS NULL AND ${t.cond}
      ORDER BY p.archived_at DESC LIMIT ?`,
    [...t.cteParams, workspaceId, since, ...t.params, MAX_CANDIDATES],
  );
  // Trashing a page trashes what is under it: only the page itself is news.
  const parents = [
    ...new Set(
      trashedAll
        .filter((p) => p.parent_id && (p.parent_type === "page" || p.parent_type === "database"))
        .map((p) => p.parent_id as string),
    ),
  ];
  const parentTrashed = new Set<string>();
  for (const slice of chunked(parents, 80))
    for (const r of await all<{ id: string }>(
      `SELECT id FROM pages WHERE archived = 1 AND archived_at > ? AND id IN (${placeholders(slice)})`,
      [since, ...slice],
    ))
      parentTrashed.add(r.id);
  const trashed = trashedAll.filter((p) => !p.parent_id || !parentTrashed.has(p.parent_id));
  if (!edited.length && !trashed.length) return EMPTY;

  // 2. What an agent wrote is not news.
  const candidateIds = [...edited, ...trashed].map((p) => p.id);
  const databaseIds = [...edited, ...trashed].flatMap((p) =>
    p.database_id ? [p.database_id] : [],
  );
  const windows = await agentWindows(workspaceId, since, [...candidateIds, ...databaseIds]);
  const byAgent = (p: PageRow, at: string | null) =>
    within(windows.get(p.id), at) || (!!p.database_id && within(windows.get(p.database_id), at));

  // 3. Only what this person may open, that AI may touch, inside the agent’s scope.
  const visible = await filterVisiblePageIds(actor.user, [...new Set(candidateIds)]);
  const excluded = new Set(ai.settings.permissions.excludedTeamspaceIds);
  const check = accessContext(ai, actor, scope);
  const reach = new Map<string, boolean>();
  const reachable = async (p: PageRow): Promise<boolean> => {
    const known = reach.get(p.id);
    if (known !== undefined) return known;
    const ok =
      visible.has(p.id) &&
      !(p.teamspace_id && excluded.has(p.teamspace_id)) &&
      (await inScope(check, { id: p.id, teamspaceId: p.teamspace_id } as PageRef));
    reach.set(p.id, ok);
    return ok;
  };

  const entries: Entry[] = [];
  const compared: string[] = [];
  const names = new Map<string, string>();
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? "someone") : "someone");
  const people = new Set<string>();
  const note = (id: string | null) => {
    if (id) people.add(id);
  };

  const pageEntries: PageRow[] = [];
  const rowEntries: PageRow[] = [];
  const created = (p: PageRow) => p.created_at > since;
  for (const p of edited) {
    const at = p.last_edited_at ?? p.created_at;
    // A row is judged change by change below (a person’s edit and an agent’s can share a row).
    if (!p.database_id && byAgent(p, created(p) ? p.created_at : at)) continue;
    if (!(await reachable(p))) continue;
    (p.database_id ? rowEntries : pageEntries).push(p);
  }
  const trashedKept: PageRow[] = [];
  for (const p of trashed) {
    if (byAgent(p, p.archived_at)) continue;
    if (!(await reachable(p))) continue;
    trashedKept.push(p);
  }

  // 4. Pages: new ones in a line, edited ones as a block-level diff.
  let diffs = 0;
  for (const p of pageEntries) {
    // A database page itself has no body to compare; its rows are listed on their own.
    if (!created(p) && p.kind !== "page") continue;
    const at = p.last_edited_at ?? p.created_at;
    const titleOf = p.title || "Untitled";
    note(p.last_edited_by ?? p.created_by);
    note(p.created_by);
    if (created(p)) {
      const [doc] = await all<{ plain_text: string | null }>(
        "SELECT plain_text FROM page_documents WHERE page_id = ?",
        [p.id],
      );
      const excerpt = oneLine(doc?.plain_text ?? "");
      entries.push({
        id: p.id,
        at,
        head: `New ${p.kind === "database" ? "database" : "page"} ${quoted(titleOf)}`,
        body: excerpt ? `Starts: ${quoted(excerpt, 300)}` : "",
        actors: new Set([p.created_by ?? ""].filter(Boolean)),
        about: new Set(),
      });
      continue;
    }
    if (diffs >= MAX_DIFFS) {
      entries.push({
        id: p.id,
        at,
        head: `Edited ${quoted(titleOf)}`,
        body: "(Too many pages changed to compare this one.)",
        actors: new Set([p.last_edited_by ?? ""].filter(Boolean)),
        about: new Set([p.created_by ?? ""].filter(Boolean)),
      });
      continue;
    }
    diffs++;
    const [earlier] = await all<{ id: string }>(
      "SELECT id FROM page_versions WHERE page_id = ? AND created_at <= ? ORDER BY created_at DESC, id DESC LIMIT 1",
      [p.id, since],
    );
    // With nothing saved before the last look, the first version after it is the best start
    // there is, and the entry says so.
    const [later] = earlier
      ? [undefined]
      : await all<{ id: string }>(
          "SELECT id FROM page_versions WHERE page_id = ? AND created_at > ? ORDER BY created_at ASC, id ASC LIMIT 1",
          [p.id, since],
        );
    const baseline = earlier?.id ?? later?.id;
    compared.push(p.id);
    if (!baseline) {
      entries.push({
        id: p.id,
        at,
        head: `Edited ${quoted(titleOf)}`,
        body: "(No earlier saved version to compare with, so what changed is not known.)",
        actors: new Set([p.last_edited_by ?? ""].filter(Boolean)),
        about: new Set([p.created_by ?? ""].filter(Boolean)),
      });
      continue;
    }
    const [before, now] = await Promise.all([
      versionDetail(p.id, baseline).catch(() => null),
      currentDetail(p.id).catch(() => null),
    ]);
    if (!before || !now) continue;
    const comparison = compareVersions(versionSide(before), versionSide(now));
    // Formatting-only changes never reach the model.
    if (!hasChanges(comparison) || onlyFormatting(comparison)) continue;
    // Everyone who saved a version since, besides whoever edited last.
    const editors = await all<{ created_by: string | null }>(
      "SELECT DISTINCT created_by FROM page_versions WHERE page_id = ? AND created_at > ? AND created_by IS NOT NULL LIMIT 8",
      [p.id, since],
    );
    const actors = new Set<string>(
      [p.last_edited_by, ...editors.map((e) => e.created_by)].filter((x): x is string => !!x),
    );
    for (const a of actors) note(a);
    entries.push({
      id: p.id,
      at,
      head: `Edited ${quoted(now.title || titleOf)}${earlier ? "" : " (compared from the first version saved after the last look, so earlier edits may be missing)"}`,
      body: renderChanges(comparison),
      actors,
      about: new Set([p.created_by ?? ""].filter(Boolean)),
    });
  }

  for (const p of trashedKept) {
    if (p.database_id) continue;
    note(p.archived_by);
    entries.push({
      id: p.id,
      at: p.archived_at ?? p.created_at,
      head: `${p.kind === "database" ? "Database" : "Page"} ${quoted(p.title || "Untitled")} moved to Trash`,
      body: "",
      actors: new Set([p.archived_by ?? ""].filter(Boolean)),
      about: new Set([p.created_by ?? ""].filter(Boolean)),
    });
  }

  // 5. Rows: property changes, new rows, rows moved to Trash.
  const rowIds = rowEntries.map((r) => r.id);
  const history: History[] = [];
  for (const slice of chunked(rowIds, 80))
    history.push(
      ...(await all<History>(
        `SELECT page_id, property_id, old_value_json, new_value_json, actor_id, created_at
           FROM property_history WHERE page_id IN (${placeholders(slice)}) AND created_at > ?
          ORDER BY created_at ASC LIMIT 600`,
        [...slice, since],
      )),
    );
  const rowsByDb = new Map<string, PageRow[]>();
  for (const r of [...rowEntries, ...trashedKept.filter((x) => x.database_id)]) {
    const list = rowsByDb.get(r.database_id as string) ?? [];
    if (!list.some((x) => x.id === r.id)) list.push(r);
    rowsByDb.set(r.database_id as string, list);
  }
  const dbTitles = new Map<string, string>();
  for (const slice of chunked([...rowsByDb.keys()], 80))
    for (const d of await all<{ id: string; title: string | null }>(
      `SELECT id, title FROM pages WHERE id IN (${placeholders(slice)})`,
      slice,
    ))
      dbTitles.set(d.id, d.title || "Untitled");

  for (const [databaseId, list] of rowsByDb) {
    const props = (await loadProperties(databaseId)).filter(
      (p) => !SKIPPED_TYPES.has(p.type) && !propertyType(p.type).isComputed,
    );
    const propById = new Map<string, PropertyDTO>(props.map((p) => [p.id, p]));
    const current = new Map(
      (
        await loadRows(
          list.map((r) => r.id),
          databaseId,
        )
      ).map((r) => [r.id, r]),
    );
    // Names of related pages and people, from the rows as they are now and as they were.
    const pseudo: { id: string; values: Record<string, unknown> }[] = [];
    const mine = history.filter((h) => list.some((r) => r.id === h.page_id));
    for (const row of current.values()) pseudo.push({ id: row.id, values: row.values });
    mine.forEach((h, i) =>
      pseudo.push(
        { id: `old${i}`, values: { [h.property_id]: parse(h.old_value_json) } },
        { id: `new${i}`, values: { [h.property_id]: parse(h.new_value_json) } },
      ),
    );
    const { lookup, hidden } = await agentLookup(check, pseudo, props);
    const textOf = (prop: PropertyDTO, value: unknown, key: string) => {
      if (hidden.has(`${key}:${prop.id}`)) return "(hidden)";
      if (value === null || value === undefined) return "";
      return oneLine(
        propertyType(prop.type).toText(value as never, prop.config, {
          ...lookup,
          options: prop.options,
        }),
      );
    };
    const assignees = (rowId: string): string[] => {
      const row = current.get(rowId);
      if (!row) return [];
      return props
        .filter((p) => p.type === "person")
        .flatMap((p) => (Array.isArray(row.values[p.id]) ? (row.values[p.id] as string[]) : []))
        .filter((x): x is string => typeof x === "string");
    };

    for (const r of list) {
      const row = current.get(r.id);
      const titleOf = row?.title || r.title || "Untitled";
      const place = `in ${quoted(dbTitles.get(databaseId) ?? "a database", 60)}`;
      const isTrashed = trashedKept.some((x) => x.id === r.id);
      if (isTrashed) {
        note(r.archived_by);
        entries.push({
          id: r.id,
          at: r.archived_at ?? r.created_at,
          head: `Row ${quoted(titleOf)} ${place} moved to Trash`,
          body: "",
          actors: new Set([r.archived_by ?? ""].filter(Boolean)),
          about: new Set([...assignees(r.id), r.created_by ?? ""].filter(Boolean)),
        });
        continue;
      }
      const about = new Set([...assignees(r.id), r.created_by ?? ""].filter(Boolean));
      for (const a of about) note(a);
      if (created(r)) {
        if (byAgent(r, r.created_at)) continue;
        note(r.created_by);
        const values = props
          .filter((p) => p.type !== "title")
          .map((p) => ({ p, text: row ? textOf(p, row.values[p.id], r.id) : "" }))
          .filter((x) => x.text)
          .slice(0, MAX_NEW_ROW_VALUES)
          .map((x) => `${x.p.name}: ${cap(x.text, 120)}`);
        entries.push({
          id: r.id,
          at: r.created_at,
          head: `New row ${quoted(titleOf)} ${place}`,
          body: values.join("\n"),
          actors: new Set([r.created_by ?? ""].filter(Boolean)),
          about,
        });
        continue;
      }
      // One line per property: where it started in this window, where it ended, who last changed it.
      const lines: string[] = [];
      const actors = new Set<string>();
      let latest = r.last_edited_at ?? r.created_at;
      const mineHere = mine
        .map((h, i) => ({ h, i }))
        .filter(({ h }) => h.page_id === r.id && !byAgent(r, h.created_at));
      const perProp = new Map<string, { first: number; last: number }>();
      for (const { h, i } of mineHere) {
        const known = perProp.get(h.property_id);
        if (known) known.last = i;
        else perProp.set(h.property_id, { first: i, last: i });
      }
      for (const [propertyId, { first, last }] of perProp) {
        const prop = propById.get(propertyId);
        if (!prop) continue;
        const before = textOf(prop, parse(mine[first]!.old_value_json), `old${first}`);
        const after = textOf(prop, parse(mine[last]!.new_value_json), `new${last}`);
        // A value changed and changed back is not a change.
        if (before === after) continue;
        lines.push(
          `${prop.name}: ${cap(before, 120) || "(empty)"} → ${cap(after, 120) || "(empty)"}`,
        );
        const lastH = mine[last]!;
        if (lastH.actor_id) {
          actors.add(lastH.actor_id);
          note(lastH.actor_id);
        }
        if (lastH.created_at > latest) latest = lastH.created_at;
        if (lines.length >= MAX_PROPERTY_CHANGES) break;
      }
      if (!lines.length) continue;
      entries.push({
        id: r.id,
        at: latest,
        head: `Row ${quoted(titleOf)} ${place} changed`,
        body: lines.join("\n"),
        actors,
        about,
      });
    }
  }

  if (!entries.length) return { ...EMPTY, compared };

  // 6. Names, order and the cap.
  const ids = [...people].filter(Boolean);
  for (const slice of chunked(ids, 80))
    for (const u of await all<{ id: string; username: string; global_name: string | null }>(
      `SELECT id, username, global_name FROM users WHERE id IN (${placeholders(slice)})`,
      slice,
    ))
      names.set(u.id, u.global_name || u.username);
  entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const blocks: string[] = [];
  const involved = new Map<string, string[]>();
  let used = 0;
  let shown = 0;
  for (const e of entries) {
    const who = [...e.actors].map(nameOf);
    const head = `- ${e.head} · by ${who.length ? who.join(", ") : "someone"} · ${stamp(e.at)} · ${pageUrl(e.id)}`;
    const body = e.body ? `\n${capLines(e.body, ENTRY_CHARS)}`.replace(/\n/g, "\n  ") : "";
    const block = `${head}${body}`;
    if (shown >= MAX_ENTRIES || used + block.length > DIGEST_CHARS) break;
    blocks.push(block);
    used += block.length + 1;
    shown++;
    for (const person of [...e.actors, ...e.about]) {
      const pages = involved.get(person) ?? [];
      if (!pages.includes(e.id)) pages.push(e.id);
      involved.set(person, pages);
    }
  }
  const left = entries.length - shown;
  if (left > 0)
    blocks.push(
      `(${left} more ${left === 1 ? "change was" : "changes were"} left out: the digest is capped. Use recent_activity or read_history to see the rest.)`,
    );
  return {
    text: blocks.join("\n"),
    total: entries.length,
    shown,
    lastChangeAt: entries[0]!.at,
    involved,
    compared,
  };
}

/**
 * Saves a version of each page the digest compared, so the next look compares from this moment
 * and an edit is reported once. A version the page already has (nothing changed) is not repeated.
 */
export async function pinBaselines(pageIds: string[]): Promise<void> {
  for (const pageId of pageIds.slice(0, MAX_DIFFS))
    await createVersion({
      pageId,
      actorId: null,
      reason: "interval",
      skipIfUnchanged: true,
    }).catch((error) => console.error("watch baseline", error));
}
