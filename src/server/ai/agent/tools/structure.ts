import { foldName } from "@/ai/fold";
import type { PropertyDTO } from "@/database/types";
import { loadProperties } from "../../../db/queries/database";
import { createPage, updatePage } from "../../../db/queries/pages";
import { createDatabase } from "../../../db/queries/properties";
import { recomputeDatabase } from "../../../db/queries/recompute";
import { createRow } from "../../../db/queries/row-writes";
import { setPropertyValues } from "../../../db/queries/values";
import type { AgentTool, ToolContext } from "../types";
import { ToolError, pageUrl, requirePageAccess, requireParent } from "./access";
import {
  MAX_PROPERTIES,
  type PeopleIndex,
  type PropertiesPlan,
  SPEC_TYPES,
  type TargetInfo,
  applyProperties,
  applyView,
  applyViews,
  lookupLinkedRows,
  mirrorStandIn,
  peopleIndex,
  planProperties,
  planView,
  propertySpecItem,
  standIn,
  titleStandIn,
  valuesFromText,
  viewSpecItem,
} from "./schema";
import {
  MAX_MARKDOWN,
  artifact,
  emojiIcon,
  existingTarget,
  markdownBlocks,
  parentSchema,
  plural,
  quote,
  refusal,
  str,
  writeNewBody,
} from "./write";

/**
 * `build_structure` and `add_view`. A structure is a root page, pages nested under it, and
 * databases placed under any of them, linked to each other by `ref`. The whole plan is checked
 * before anything is written (names, refs, depth, counts, formulas, relations, rollups, views,
 * filters, every row's values and the rows its relations name), and every problem found is
 * returned in one go so the model can fix it in a single further call. Only then is it built,
 * in dependency order, through the same write paths a person's edits use. It only ever makes
 * new things: a relation to an existing database is one-way, so no existing page or database is
 * touched.
 */

/** What one call may build. Sized so a realistic hub fits in a single step's output. */
export const LIMITS = {
  pages: 40,
  /** Levels below the root page. */
  depth: 4,
  databases: 8,
  rowsPerDatabase: 30,
  rows: 120,
  viewsPerDatabase: 6,
  /** Characters of markdown per page; longer bodies belong in a follow-up edit_page. */
  body: 8000,
} as const;

const REF = /^[A-Za-z0-9_-]{1,40}$/;
const ROOT = "root";

type PagePlan = {
  ref: string;
  title: string;
  icon: ReturnType<typeof emojiIcon>;
  markdown: string;
  parent: string;
  depth: number;
};

type RowPlan = { input: Record<string, unknown>; title: string };

type DatabasePlan = {
  ref: string;
  title: string;
  icon: ReturnType<typeof emojiIcon>;
  parent: string;
  properties: PropertiesPlan;
  views: unknown[];
  rows: RowPlan[];
  /** Rows of an existing database that a relation cell names, found while checking the plan. */
  existingLinks: Map<string, string[]>;
  /** False when its properties had problems: its views and rows weren’t checked against them. */
  checked: boolean;
};

type StructurePlan = {
  root: { title: string; icon: ReturnType<typeof emojiIcon>; markdown: string };
  pages: PagePlan[];
  databases: DatabasePlan[];
  notes: string[];
};

const objects = (v: unknown): Record<string, unknown>[] =>
  (Array.isArray(v) ? v : []).map(
    (x) => (x && typeof x === "object" ? x : {}) as Record<string, unknown>,
  );

const list = (items: string[], max = 6) =>
  `${items.slice(0, max).map(quote).join(", ")}${items.length > max ? ", …" : ""}`;

/**
 * Checks a whole plan. Returns every problem found; nothing has been written. With none, the
 * plan is what `buildPlan` will make.
 */
async function planStructure(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ plan: StructurePlan; problems: string[] }> {
  const problems: string[] = [];
  const notes: string[] = [];
  const bad = (text: string) => problems.push(text);
  // Person cells are checked against the members now, so a wrong name fails the plan, not a row.
  const people = await peopleIndex(ctx);

  const rootTitle = str(args.title, 300);
  if (!rootTitle) bad("the root page needs a title");
  const rootMarkdown = str(args.markdown, MAX_MARKDOWN);
  if (rootMarkdown.length > LIMITS.body)
    bad(
      `the root page’s markdown is ${rootMarkdown.length} characters; keep it under ${LIMITS.body} and add more later with edit_page`,
    );

  // ---- Pages and databases: refs, counts, parents, depth.
  const rawPages = objects(args.pages);
  const rawDbs = objects(args.databases);
  if (rawPages.length > LIMITS.pages)
    bad(
      `${rawPages.length} pages is over the limit of ${LIMITS.pages}; build the rest in a second call under one of these pages`,
    );
  if (rawDbs.length > LIMITS.databases)
    bad(`${rawDbs.length} databases is over the limit of ${LIMITS.databases}`);

  const kinds = new Map<string, "page" | "database">([[ROOT, "page"]]);
  const claim = (ref: string, kind: "page" | "database", what: string): boolean => {
    if (!REF.test(ref)) {
      bad(`${what} has ref ${quote(ref)}; refs are 1–40 letters, digits, “-” or “_”`);
      return false;
    }
    if (kinds.has(ref)) {
      bad(
        `${what}: the ref ${quote(ref)} is used more than once${ref === ROOT ? " (“root” is the root page)" : ""}`,
      );
      return false;
    }
    kinds.set(ref, kind);
    return true;
  };

  const pages: PagePlan[] = [];
  rawPages.slice(0, LIMITS.pages).forEach((p, i) => {
    const title = str(p.title, 300);
    const ref = str(p.ref, 40) || `page-${i + 1}`;
    const what = `page ${i + 1}${title ? ` (${quote(title)})` : ""}`;
    if (!title) bad(`${what} needs a title`);
    const markdown = str(p.markdown, MAX_MARKDOWN);
    if (markdown.length > LIMITS.body)
      bad(
        `${what}: markdown is ${markdown.length} characters; keep it under ${LIMITS.body} and add more later with edit_page`,
      );
    if (!claim(ref, "page", what)) return;
    pages.push({
      ref,
      title,
      icon: emojiIcon(p.icon),
      markdown,
      parent: str(p.parent, 40) || ROOT,
      depth: 0,
    });
  });

  const byRef = new Map(pages.map((p) => [p.ref, p]));
  const depthOf = (p: PagePlan, trail: string[] = []): number => {
    if (p.depth) return p.depth;
    const parent = byRef.get(p.parent);
    const above =
      p.parent === ROOT
        ? 0
        : parent && !trail.includes(p.ref)
          ? depthOf(parent, [...trail, p.ref])
          : -1;
    // 0 means not placed: an unknown parent or a loop.
    if (above < 0 || (p.parent !== ROOT && !above)) return 0;
    p.depth = above + 1;
    return p.depth;
  };
  for (const p of pages) {
    if (p.parent !== ROOT && !byRef.has(p.parent)) {
      bad(
        `page ${quote(p.title)} has parent ${quote(p.parent)}, which isn’t a page ref in this plan (use “root” or another page’s ref)`,
      );
      continue;
    }
    if (!depthOf(p)) bad(`page ${quote(p.title)} is part of a parent loop`);
    else if (p.depth > LIMITS.depth)
      bad(
        `page ${quote(p.title)} is ${p.depth} levels below the root; the limit is ${LIMITS.depth}`,
      );
  }

  type RawDb = {
    ref: string;
    title: string;
    raw: Record<string, unknown>;
    parent: string;
  };
  const dbs: RawDb[] = [];
  rawDbs.slice(0, LIMITS.databases).forEach((d, i) => {
    const title = str(d.title, 300);
    const ref = str(d.ref, 40);
    const what = `database ${i + 1}${title ? ` (${quote(title)})` : ""}`;
    if (!title) bad(`${what} needs a title`);
    if (!ref) {
      bad(`${what} needs a ref, so relations can name it`);
      return;
    }
    if (!claim(ref, "database", what)) return;
    const parent = str(d.parent, 40) || ROOT;
    if (kinds.get(parent) !== "page" || (parent !== ROOT && !byRef.has(parent)))
      bad(
        `${what}: parent ${quote(parent)} isn’t a page ref in this plan (use “root” or a page’s ref)`,
      );
    dbs.push({ ref, title: title || "Untitled", raw: d, parent });
  });
  const dbByRef = new Map(dbs.map((d) => [d.ref, d]));

  // ---- Properties. A relation can name a database in this build by ref, so what each database
  // will have is worked out first: its own properties by name and type, plus the back-links the
  // other databases' two-way relations add to it (a rollup may read one of those).
  const shapeOf = (d: RawDb): PropertyDTO[] => [
    titleStandIn(),
    ...objects(d.raw.properties).flatMap((spec) => {
      const name = str(spec.name, 100);
      if (!name) return [];
      const type = SPEC_TYPES.includes(spec.type as never) ? (spec.type as never) : "text";
      return [standIn(name, type, spec.target ? { targetDatabaseId: str(spec.target, 64) } : {})];
    }),
  ];
  const shapes = new Map(dbs.map((d) => [d.ref, shapeOf(d)]));
  const mirrors = new Map<string, PropertyDTO[]>();
  for (const d of dbs)
    for (const spec of objects(d.raw.properties).slice(0, MAX_PROPERTIES)) {
      const target = str(spec.target, 64);
      if (spec.type !== "relation" || spec.two_way === false || target === d.ref) continue;
      if (!dbByRef.has(target)) continue;
      const list = mirrors.get(target) ?? [];
      list.push(
        mirrorStandIn(
          { key: d.ref, title: d.title },
          { reverseName: str(spec.reverse_name, 100) || undefined },
          [...(shapes.get(target) ?? []), ...list],
        ),
      );
      mirrors.set(target, list);
    }

  const resolveLocal = async (key: string, twoWay: boolean): Promise<TargetInfo> => {
    const local = dbByRef.get(key);
    if (local)
      return {
        key,
        local: true,
        title: local.title,
        props: [...(shapes.get(key) ?? []), ...(mirrors.get(key) ?? [])],
      };
    if (!/^[0-9A-Z]{26}$/.test(key))
      throw new ToolError(
        `no database has the ref ${quote(key)} in this plan (refs: ${[...dbByRef.keys()].join(", ") || "none"}); an existing database is given by its id`,
      );
    return existingTarget(ctx, key, twoWay);
  };

  const planned: DatabasePlan[] = [];
  for (const d of dbs) {
    const label = `database ${quote(d.title)}`;
    const properties = await planProperties(d.raw.properties, {
      existing: [titleStandIn()],
      strict: true,
      resolveTarget: resolveLocal,
      selfKey: d.ref,
      mirrors: mirrors.get(d.ref),
      // A back-link in an existing database would change it; a build only makes new things.
      allowTwoWayExisting: false,
      label,
    });
    problems.push(...properties.problems);
    notes.push(...properties.notes.map((n) => `${d.title}: ${n}`));

    // Views and rows are checked against the properties, so a database whose own properties
    // are wrong waits for the next call rather than adding a pile of knock-on problems.
    const checked = !properties.problems.length;
    const views = (Array.isArray(d.raw.views) ? d.raw.views : []) as unknown[];
    if (views.length > LIMITS.viewsPerDatabase)
      bad(`${label} has ${views.length} views; the limit is ${LIMITS.viewsPerDatabase}`);
    if (checked)
      for (const view of views.slice(0, LIMITS.viewsPerDatabase))
        problems.push(...planView(view, properties.props, `${label}, `).problems);

    const rawRows = objects(d.raw.rows);
    if (rawRows.length > LIMITS.rowsPerDatabase)
      bad(
        `${label} has ${rawRows.length} rows; the limit is ${LIMITS.rowsPerDatabase} per database (add the rest later with add_rows)`,
      );
    const rows: RowPlan[] = [];
    rawRows.slice(0, LIMITS.rowsPerDatabase).forEach((input, i) => {
      const parsed = valuesFromText(checked ? properties.props : [titleStandIn()], input, people);
      const at = `${label}, row ${i + 1}${parsed.title ? ` (${quote(parsed.title)})` : ""}`;
      if (!parsed.title) bad(`${at} has no Name`);
      if (checked) for (const p of parsed.problems) bad(`${at}: ${p}`);
      rows.push({ input, title: parsed.title ?? "" });
    });
    planned.push({
      ref: d.ref,
      title: d.title,
      icon: emojiIcon(d.raw.icon),
      parent: d.parent,
      properties,
      views,
      rows,
      existingLinks: new Map(),
      checked,
    });
  }
  const totalRows = planned.reduce((n, d) => n + d.rows.length, 0);
  if (totalRows > LIMITS.rows)
    bad(
      `${totalRows} rows in all is over the limit of ${LIMITS.rows}; build with fewer and add the rest later with add_rows`,
    );

  // ---- Relation cells: every title must name exactly one row.
  const titlesOf = new Map(
    planned.map((d) => {
      const counts = new Map<string, number>();
      for (const r of d.rows)
        counts.set(foldName(r.title), (counts.get(foldName(r.title)) ?? 0) + 1);
      return [d.ref, counts] as const;
    }),
  );
  for (const d of planned.filter((x) => x.checked)) {
    for (const [index, row] of d.rows.entries()) {
      const at = `database ${quote(d.title)}, row ${index + 1} (${quote(row.title)})`;
      for (const cell of valuesFromText(d.properties.props, row.input, people).relations) {
        const key = String(cell.prop.config?.targetDatabaseId ?? "");
        if (!cell.tokens.length) continue;
        if (cell.prop.config?.limit === "single" && cell.tokens.length > 1)
          bad(`${at}: ${quote(cell.prop.name)} takes one row, but ${cell.tokens.length} are given`);
        const target = planned.find((t) => t.ref === key);
        if (target) {
          const counts = titlesOf.get(key)!;
          for (const token of cell.tokens) {
            const n = counts.get(foldName(token)) ?? 0;
            if (n === 0)
              bad(
                `${at}: ${quote(cell.prop.name)} names ${quote(token)}, which isn’t a row of ${quote(target.title)} in this plan (its rows: ${list(target.rows.map((r) => r.title))})`,
              );
            else if (n > 1)
              bad(
                `${at}: ${quote(cell.prop.name)} names ${quote(token)}, but ${quote(target.title)} has ${n} rows with that title; give the rows distinct titles`,
              );
          }
        } else {
          const found = await lookupLinkedRows(
            ctx,
            { ...cell.prop, config: { ...cell.prop.config, twoWay: false } },
            cell.tokens,
          );
          for (const p of found.problems) bad(`${at}: ${p}`);
          if (!found.problems.length)
            d.existingLinks.set(`${index}:${foldName(cell.prop.name)}`, found.ids);
        }
      }
    }
  }

  return {
    plan: {
      root: { title: rootTitle, icon: emojiIcon(args.icon), markdown: rootMarkdown },
      pages: [...pages].sort((a, b) => a.depth - b.depth),
      databases: planned,
      notes,
    },
    problems,
  };
}

/** The tree of what was made, small enough to read back: ids, titles and URLs. */
function treeOf(
  plan: StructurePlan,
  ids: Map<string, string>,
  counts: Map<string, { properties: number; views: number; rows: number }>,
) {
  type Node = {
    id: string;
    title: string;
    url: string;
    pages?: Node[];
    databases?: Record<string, unknown>[];
  };
  const node = (ref: string, title: string): Node => {
    const id = ids.get(ref)!;
    const pagesBelow = plan.pages.filter((p) => p.parent === ref && ids.has(p.ref));
    const dbsBelow = plan.databases.filter((d) => d.parent === ref && ids.has(d.ref));
    return {
      id,
      title,
      url: pageUrl(id),
      ...(pagesBelow.length ? { pages: pagesBelow.map((p) => node(p.ref, p.title)) } : {}),
      ...(dbsBelow.length
        ? {
            databases: dbsBelow.map((d) => ({
              ref: d.ref,
              id: ids.get(d.ref)!,
              title: d.title,
              url: pageUrl(ids.get(d.ref)!),
              ...counts.get(d.ref),
            })),
          }
        : {}),
    };
  };
  return node(ROOT, plan.root.title);
}

export const buildStructureTool: AgentTool = {
  name: "build_structure",
  defer: true,
  group: "Building",
  summary: "Build a whole system of linked pages and databases in one call",
  description: `Builds a whole structure in one call: a root page, pages under it with markdown, and databases under any of them, linked to each other by ref (relations, rollups, formulas), with views and rows. Rows name related rows by title. The whole plan is checked first: if anything is wrong, nothing is made and every problem is returned. Limits: ${LIMITS.pages} pages (${LIMITS.depth} levels deep), ${LIMITS.databases} databases, ${LIMITS.rowsPerDatabase} rows each (${LIMITS.rows} in all). Keep page bodies short; add more later with edit_page. Only creates new things.`,
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: "The root page." },
      markdown: { type: "string", description: "Its body. Don’t repeat the title." },
      icon: { type: "string", description: "One emoji, optional." },
      parent: parentSchema,
      pages: {
        type: "array",
        maxItems: LIMITS.pages,
        items: {
          type: "object",
          properties: {
            ref: {
              type: "string",
              description: "Short name, only needed if something sits under this page.",
            },
            title: { type: "string" },
            parent: {
              type: "string",
              description: "Ref of the page it goes under. Default: the root.",
            },
            markdown: { type: "string" },
            icon: { type: "string" },
          },
          required: ["title"],
        },
      },
      databases: {
        type: "array",
        maxItems: LIMITS.databases,
        items: {
          type: "object",
          properties: {
            ref: {
              type: "string",
              description: "Short name other databases’ relations use as target.",
            },
            title: { type: "string" },
            parent: {
              type: "string",
              description: "Ref of the page it goes under. Default: the root.",
            },
            icon: { type: "string" },
            properties: { type: "array", maxItems: MAX_PROPERTIES, items: propertySpecItem },
            views: { type: "array", maxItems: LIMITS.viewsPerDatabase, items: viewSpecItem },
            rows: {
              type: "array",
              maxItems: LIMITS.rowsPerDatabase,
              description:
                'Each row maps property names to values: {"Name":"Acme","Industry":"Retail","Deals":["Renewal"]}. A relation cell lists titles of rows in the related database (in this plan).',
              items: { type: "object" },
            },
          },
          required: ["ref", "title"],
        },
      },
    },
    required: ["title"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) => `Building ${quote(str(args.title, 80) || "a structure")}`,
  async run(args, ctx) {
    // Where it goes is checked first, as create_page checks it: a person who can't add pages
    // there gets that answer, not a list of plan problems.
    const parent = await requireParent(ctx, args.parent as never);
    if (parent.parentType === "database")
      throw new ToolError("A structure can’t go inside a database. Pick a page or a teamspace.");
    const { plan, problems } = await planStructure(args, ctx);
    if (problems.length) throw refusal("this plan", problems);

    const actorId = ctx.actor.user.id;
    const ids = new Map<string, string>();
    const counts = new Map<string, { properties: number; views: number; rows: number }>();
    try {
      // Pages: the root, then each level under it.
      const root = await createPage({
        parentType: parent.parentType,
        parentId: parent.parentId,
        title: plan.root.title,
        icon: plan.root.icon,
        actorId,
        workspaceId: parent.workspaceId,
      });
      ids.set(ROOT, root.id);
      artifact(ctx, "page", { id: root.id, title: plan.root.title, icon: plan.root.icon });
      for (const p of plan.pages) {
        const made = await createPage({
          parentType: "page",
          parentId: ids.get(p.parent)!,
          title: p.title,
          icon: p.icon,
          actorId,
          workspaceId: parent.workspaceId,
        });
        ids.set(p.ref, made.id);
        artifact(ctx, "page", { id: made.id, title: p.title, icon: p.icon });
      }

      // Databases, then their properties (all of them, so relations can point anywhere in the
      // build), views, rows and links.
      const placeholders = new Map<string, string>();
      for (const d of plan.databases) {
        const { databaseId, viewId } = await createDatabase({
          parentType: "page",
          parentId: ids.get(d.parent)!,
          title: d.title,
          actorId,
          workspaceId: parent.workspaceId,
          withDefaultProperties: false,
        });
        if (d.icon) await updatePage(databaseId, { icon: d.icon }, actorId);
        ids.set(d.ref, databaseId);
        placeholders.set(d.ref, viewId);
        counts.set(d.ref, { properties: 0, views: 0, rows: 0 });
        artifact(ctx, "database", { id: databaseId, title: d.title, icon: d.icon });
      }
      const made = await applyProperties(
        plan.databases.map((d) => ({ databaseId: ids.get(d.ref)!, plans: d.properties.plans })),
        ids,
        actorId,
      );
      for (const d of plan.databases)
        counts.get(d.ref)!.properties = made.get(ids.get(d.ref)!)?.length ?? 0;
      for (const d of plan.databases)
        if (d.views.length)
          counts.get(d.ref)!.views = await applyViews(
            ids.get(d.ref)!,
            placeholders.get(d.ref)!,
            d.views,
            actorId,
          );
      await seedRows(plan, ids, counts, actorId, await peopleIndex(ctx));

      // Page bodies last: the structure is whole by the time they fill in.
      const bodies = [
        { ref: ROOT, title: plan.root.title, markdown: plan.root.markdown },
        ...plan.pages,
      ];
      for (const b of bodies)
        if (b.markdown)
          await writeNewBody(ctx, ids.get(b.ref)!, markdownBlocks(b.markdown, b.title));
    } catch (error) {
      if (ctx.signal.aborted || (error as Error)?.name === "AbortError") throw error;
      if (!ids.size) throw error;
      // Part of it exists. Say what, so the model carries on from there instead of building
      // it all again (which would duplicate the pages that were made).
      return {
        content: `The build stopped part-way (${
          error instanceof ToolError || (error as { status?: number }).status
            ? (error as Error).message
            : "a problem on Easel’s side"
        }). What exists so far (do not build these again; finish with the other tools): ${JSON.stringify(treeOf(plan, ids, counts))}`,
        detail: `Built part of ${quote(plan.root.title)}`,
        isError: true,
      };
    }

    const tree = treeOf(plan, ids, counts);
    const pagesMade = ids.size - plan.databases.length;
    return {
      content: JSON.stringify({
        in: parent.label,
        ...tree,
        ...(plan.notes.length ? { notes: plan.notes.slice(0, 8) } : {}),
      }),
      detail: `Built ${quote(plan.root.title)}: ${plural(pagesMade, "page")}, ${plural(plan.databases.length, "database")}`,
    };
  },
};

/**
 * Rows of every database, then the links between them. Rows go in first without their
 * relations; once every row exists, each link is set (and, for a two-way relation, its
 * back-link too, so a cell filled in on either side agrees with the other), then formulas
 * and rollups are worked out.
 */
async function seedRows(
  plan: StructurePlan,
  ids: Map<string, string>,
  counts: Map<string, { properties: number; views: number; rows: number }>,
  actorId: string,
  people: PeopleIndex,
) {
  const refOf = new Map([...ids].map(([ref, id]) => [id, ref]));
  const rowIds = new Map<string, Map<string, string>>();
  const rowDb = new Map<string, string>();
  const pending: {
    rowId: string;
    databaseId: string;
    cell: { prop: PropertyDTO; tokens: string[] };
    key: string;
    ref: string;
  }[] = [];
  const realProps = new Map<string, PropertyDTO[]>();

  for (const d of plan.databases) {
    const databaseId = ids.get(d.ref)!;
    const props = await loadProperties(databaseId);
    realProps.set(d.ref, props);
    const byTitle = new Map<string, string>();
    for (const [index, row] of d.rows.entries()) {
      const parsed = valuesFromText(props, row.input, people);
      const created = await createRow({
        databaseId,
        actorId,
        title: parsed.title ?? "",
        values: parsed.values,
        skipAutomations: true,
      });
      byTitle.set(foldName(row.title), created.id);
      rowDb.set(created.id, databaseId);
      for (const cell of parsed.relations)
        if (cell.tokens.length)
          pending.push({
            rowId: created.id,
            databaseId,
            cell,
            key: `${index}:${foldName(cell.prop.name)}`,
            ref: d.ref,
          });
    }
    rowIds.set(d.ref, byTitle);
    counts.get(d.ref)!.rows = d.rows.length;
  }

  const want = new Map<string, Map<string, Set<string>>>();
  const add = (rowId: string, propId: string, to: string) => {
    const props = want.get(rowId) ?? new Map<string, Set<string>>();
    const set = props.get(propId) ?? new Set<string>();
    set.add(to);
    props.set(propId, set);
    want.set(rowId, props);
  };
  for (const p of pending) {
    const db = plan.databases.find((d) => d.ref === p.ref)!;
    const targetRef = refOf.get(String(p.cell.prop.config?.targetDatabaseId ?? ""));
    const targets = targetRef
      ? p.cell.tokens
          .map((t) => rowIds.get(targetRef)?.get(foldName(t)))
          .filter((id): id is string => !!id)
      : (db.existingLinks.get(p.key) ?? []);
    const limited = p.cell.prop.config?.limit === "single" ? targets.slice(0, 1) : targets;
    for (const to of limited) {
      add(p.rowId, p.cell.prop.id, to);
      const mirror = p.cell.prop.config?.syncedPropertyId;
      if (targetRef && p.cell.prop.config?.twoWay && typeof mirror === "string")
        add(to, mirror, p.rowId);
    }
  }
  for (const [rowId, props] of want)
    await setPropertyValues(
      rowId,
      rowDb.get(rowId)!,
      Object.fromEntries([...props].map(([propId, set]) => [propId, [...set]])),
      actorId,
      { skipAutomations: true },
    );

  // Formulas first, then rollups (which may read them).
  const computed = plan.databases.filter((d) =>
    d.properties.plans.some((p) => p.type === "formula" || p.type === "rollup"),
  );
  const rollups = (d: (typeof computed)[number]) =>
    d.properties.plans.some((p) => p.type === "rollup");
  for (const d of [...computed.filter((x) => !rollups(x)), ...computed.filter(rollups)])
    await recomputeDatabase(ids.get(d.ref)!);
}

// ---------------------------------------------------------------------------------------------

export const addViewTool: AgentTool = {
  name: "add_view",
  defer: true,
  group: "Building",
  summary: "Add a table, board, calendar, timeline or chart view to a database",
  description:
    "Adds a view to an existing database: table, board, list, gallery, calendar, timeline or chart, with grouping, sorts, filters and the columns shown. Properties are named; filter and sort values are checked against the database, and anything it can’t use is reported rather than ignored.",
  parameters: {
    type: "object",
    properties: { database_id: { type: "string" }, ...viewSpecItem.properties },
    required: ["database_id", "layout"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) => `Adding the ${quote(str(args.name, 60) || str(args.layout, 20) || "new")} view`,
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.database_id, "edit");
    if (page.kind !== "database") throw new ToolError(`“${page.title}” is not a database.`);
    const { database_id: _id, ...spec } = args;
    const { plan, problems } = planView(spec, await loadProperties(page.id));
    if (!plan) throw refusal(`the view for ${quote(page.title)}`, problems);
    const viewId = await applyView(page.id, plan, ctx.actor.user.id);
    artifact(ctx, "database", page);
    return {
      content: JSON.stringify({ view_id: viewId, name: plan.name, layout: plan.layout }),
      detail: `Added the ${quote(plan.name)} view to ${quote(page.title)}`,
    };
  },
};
