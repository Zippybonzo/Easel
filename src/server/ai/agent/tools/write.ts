import type { AiSuggestedEdit } from "@/ai/types";
import { propertyType } from "@/database/properties/registry";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { db } from "../../../db/client";
import { loadProperties } from "../../../db/queries/database";
import { archivePage, createPage, movePage, updatePage } from "../../../db/queries/pages";
import { createDatabase, createProperty } from "../../../db/queries/properties";
import { createRow, updateRowValues } from "../../../db/queries/row-writes";
import { requireRowsOf } from "../../../db/queries/rows";
import { invalidateSidebar } from "../../../db/queries/sidebar";
import { pageDocuments } from "../../../db/schema";
import { blocksToPlainText } from "../../../durable-objects/yjs-blocks";
import { markdownToBlocks } from "../../../import/markdown-parser";
import { requireParentPermission } from "../../../permissions/targets";
import { enqueue } from "../../../queue/producer";
import type { BlockOp } from "../doc-ops";
import type { AgentTool, ToolContext } from "../types";
import {
  ToolError,
  canReachPage,
  iconText,
  pageUrl,
  requirePageAccess,
  requireParent,
} from "./access";
import { blockPlainText, cleanBlockId, flattenBlocks, pageBlocks } from "./content";
import { versionBeforeEdit, writeLive } from "./live";

/**
 * The tools that change things: pages (create, edit, rename, move, move to Trash), databases
 * (create, add properties, add rows, update rows) and suggested edits (proposed, never applied). Each one goes through
 * the same write paths a person's edit does, so recompute jobs, live updates, search indexing
 * and activity all still happen, and checks the person's permission on every id first.
 */

const str = (v: unknown, max = 2000): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const quote = (s: string) => `“${s.length > 48 ? `${s.slice(0, 46)}…` : s}”`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const MAX_MARKDOWN = 60_000;

/** Markdown to editor blocks, dropping a leading `# Title` that only repeats the title. */
export function markdownBlocks(
  markdown: string,
  title?: string,
): ReturnType<typeof markdownToBlocks> {
  let body = markdown.slice(0, MAX_MARKDOWN).replace(/\r\n?/g, "\n");
  const heading = /^\s*#\s+(.+)\n?/.exec(body);
  if (heading && title && heading[1]!.trim().toLowerCase() === title.trim().toLowerCase())
    body = body.slice(heading[0].length);
  return markdownToBlocks(body.trim());
}

const emojiIcon = (v: unknown) => {
  const emoji = str(v, 16);
  return emoji && !/^[\w\s]+$/.test(emoji) ? { type: "emoji" as const, emoji } : undefined;
};

function artifact(
  ctx: ToolContext,
  kind: "page" | "database" | "row",
  page: { id: string; title: string; icon?: unknown },
) {
  ctx.emit({
    t: "artifact",
    kind,
    id: page.id,
    title: page.title || "Untitled",
    icon: iconText(page.icon),
    url: pageUrl(page.id),
  });
}

/**
 * A new page's body. Written through the page's Durable Object so it fills in live if the
 * person has already opened it from the chat; when the object can't take it (it isn't running,
 * as under `next dev`), straight into the stored snapshot, which a page nobody has opened
 * loads from.
 */
async function writeNewBody(
  ctx: ToolContext,
  pageId: string,
  blocks: ReturnType<typeof markdownToBlocks>,
) {
  if (!blocks.length) return;
  const live = await writeLive(ctx, pageId, [{ op: "append", blocks }]).catch(() => null);
  if (live?.applied) return;
  await db()
    .update(pageDocuments)
    .set({
      snapshotJson: blocks,
      plainText: blocksToPlainText(blocks),
      updatedAt: nowIso(),
    })
    .where(eq(pageDocuments.pageId, pageId));
  await enqueue({ type: "index_page", pageId });
}

const parentSchema = {
  type: "object",
  description:
    'Where the page goes. {"type":"page","id":…} under a page, {"type":"teamspace","id":…} at the top of a teamspace, {"type":"private"} in the person’s Private section (the default).',
  properties: {
    type: { type: "string", enum: ["page", "teamspace", "private"] },
    id: { type: "string" },
  },
};

// ---------------------------------------------------------------------------------------------
// Pages

export const createPageTool: AgentTool = {
  name: "create_page",
  description:
    "Creates a new page from markdown (headings, lists, to-dos, quotes, code, tables). Returns its id. Put it where the person asked; if they didn’t say, use their Private section.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      markdown: { type: "string", description: "The body. Do not repeat the title as a heading." },
      parent: parentSchema,
      icon: { type: "string", description: "One emoji, optional." },
    },
    required: ["title"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) => `Creating ${quote(str(args.title, 80) || "a page")}`,
  async run(args, ctx) {
    const title = str(args.title, 300) || "Untitled";
    const parent = await requireParent(ctx, args.parent as never);
    const icon = emojiIcon(args.icon);
    const blocks = markdownBlocks(str(args.markdown, MAX_MARKDOWN), title);
    let id: string;
    if (parent.parentType === "database") {
      const row = await createRow({
        databaseId: parent.parentId,
        actorId: ctx.actor.user.id,
        title,
      });
      id = row.id;
      if (icon) await updatePage(id, { icon }, ctx.actor.user.id);
    } else {
      const page = await createPage({
        parentType: parent.parentType,
        parentId: parent.parentId,
        title,
        icon,
        actorId: ctx.actor.user.id,
        workspaceId: parent.workspaceId,
      });
      id = page.id;
    }
    // The card appears as soon as the page exists, so it can be opened while it fills in.
    artifact(ctx, parent.parentType === "database" ? "row" : "page", { id, title, icon });
    await writeNewBody(ctx, id, blocks);
    return {
      content: JSON.stringify({ id, title, in: parent.label, url: pageUrl(id) }),
      detail: `Created ${quote(title)}`,
    };
  },
};

const editSchema = {
  type: "array",
  maxItems: 20,
  items: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["append", "insert_after", "replace", "delete"] },
      block_id: {
        type: "string",
        description:
          "From read_page with block_ids. insert_after with no block_id inserts at the top.",
      },
      to_block_id: {
        type: "string",
        description: "replace/delete: the last block of a run of sibling blocks.",
      },
      markdown: { type: "string" },
    },
    required: ["op"],
  },
};

export const editPageTool: AgentTool = {
  name: "edit_page",
  description:
    "Changes an existing page's body in place, merging with anyone editing it: append to the end, insert after a block, replace a block (or a run of blocks) or delete blocks. Read the page with block_ids first so you have the ids.",
  parameters: {
    type: "object",
    properties: { page_id: { type: "string" }, edits: editSchema },
    required: ["page_id", "edits"],
    additionalProperties: false,
  },
  kind: "write",
  label: () => "Editing a page",
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.page_id, "edit");
    if (page.kind !== "page") throw new ToolError(`“${page.title}” has no page body to edit.`);
    const edits = Array.isArray(args.edits) ? args.edits.slice(0, 20) : [];
    if (!edits.length) throw new ToolError("Give at least one edit.");
    const ops: BlockOp[] = edits.map((raw) => {
      const e = raw as Record<string, unknown>;
      const op = str(e.op, 20);
      const blockId = cleanBlockId(e.block_id);
      const toBlockId = cleanBlockId(e.to_block_id);
      const markdown = str(e.markdown, MAX_MARKDOWN);
      const blocks = markdownBlocks(markdown);
      if (op === "delete") {
        if (!blockId) throw new ToolError("delete needs a block_id.");
        return { op: "delete", blockId, toBlockId };
      }
      if (op !== "append" && op !== "insert_after" && op !== "replace")
        throw new ToolError(`Unknown op “${op}”. Use append, insert_after, replace or delete.`);
      // An empty body would apply nothing (or, for replace, quietly delete the block).
      if (!markdown)
        throw new ToolError(
          op === "replace"
            ? "replace needs markdown. To remove a block, use delete."
            : `${op} needs markdown to add.`,
        );
      if (op === "append") return { op: "append", blocks };
      if (op === "insert_after") return { op: "insert_after", blockId, blocks };
      if (!blockId) throw new ToolError("replace needs a block_id.");
      return { op: "replace", blockId, toBlockId, blocks };
    });
    await versionBeforeEdit(ctx, page.id);
    const result = await writeLive(ctx, page.id, ops).catch(() => {
      throw new ToolError("The page couldn’t be edited just now. Try again in a moment.");
    });
    if (!result.applied)
      throw new ToolError(
        `None of those blocks are on “${page.title}” any more (${result.missing.join(", ")}). Read it again with block_ids.`,
      );
    ctx.emit({
      t: "artifact",
      kind: "page",
      id: page.id,
      title: page.title,
      icon: iconText(page.icon),
      url: `${pageUrl(page.id)}?edited=1`,
    });
    return {
      content: `Applied ${plural(result.applied, "edit")} to “${page.title}”. A version from before the edit is in the page's history if they want to undo it.${
        result.missing.length
          ? ` Not found, skipped: ${result.missing.join(", ")}. Read the page again with block_ids.`
          : ""
      }`,
      detail: `Edited ${quote(page.title)}`,
    };
  },
};

export const renamePageTool: AgentTool = {
  name: "rename_page",
  description: "Renames a page or changes its icon (one emoji).",
  parameters: {
    type: "object",
    properties: {
      page_id: { type: "string" },
      title: { type: "string" },
      icon: { type: "string" },
    },
    required: ["page_id"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) => (args.title ? `Renaming to ${quote(str(args.title, 80))}` : "Changing an icon"),
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.page_id, "edit");
    const title = str(args.title, 300);
    const icon = emojiIcon(args.icon);
    if (!title && !icon) throw new ToolError("Give a new title or an icon.");
    await updatePage(
      page.id,
      { ...(title ? { title } : {}), ...(icon ? { icon } : {}) },
      ctx.actor.user.id,
    );
    artifact(ctx, page.databaseId ? "row" : page.kind === "database" ? "database" : "page", {
      id: page.id,
      title: title || page.title,
      icon: icon ?? page.icon,
    });
    return {
      content: `Done. “${page.title}”${title ? ` is now “${title}”` : " has a new icon"}.`,
      detail: title ? `Renamed to ${quote(title)}` : "Icon changed",
    };
  },
};

export const trashPageTool: AgentTool = {
  name: "trash_page",
  description:
    "Moves a page (and everything inside it) to Trash, where it can be restored. Nothing is deleted for good. Only when the person clearly asked.",
  parameters: {
    type: "object",
    properties: { page_id: { type: "string" } },
    required: ["page_id"],
    additionalProperties: false,
  },
  kind: "write",
  label: () => "Moving a page to Trash",
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.page_id, "full");
    await archivePage(page.id, ctx.actor.user.id, true);
    return {
      content: `Moved “${page.title}” to Trash. It can be restored from Trash.`,
      detail: `Moved ${quote(page.title)} to Trash`,
    };
  },
};

export const movePageTool: AgentTool = {
  name: "move_page",
  description:
    "Moves a page, with everything inside it, under another page, to the top of a teamspace, or to the person’s Private section. Who can see it afterwards follows its new place: moving it to Private hides it from everyone else. Only when the person asked.",
  parameters: {
    type: "object",
    properties: {
      page_id: { type: "string" },
      parent: {
        ...parentSchema,
        description:
          'The destination, required. {"type":"page","id":…}, {"type":"teamspace","id":…} or {"type":"private"}.',
      },
    },
    required: ["page_id", "parent"],
    additionalProperties: false,
  },
  kind: "write",
  label: () => "Moving a page",
  async run(args, ctx) {
    // A move has no safe default destination: leaving `parent` out must not mean “Private”.
    const wanted = args.parent as { type?: unknown; id?: unknown } | undefined;
    if (!wanted || typeof wanted !== "object" || (!wanted.type && !wanted.id))
      throw new ToolError(
        'Say where to move it: {"type":"page","id":…}, {"type":"teamspace","id":…} or {"type":"private"}.',
      );
    // The same rules as the move in the app: full access to the page, edit access to the place.
    const { page } = await requirePageAccess(ctx, args.page_id, "full");
    if (page.databaseId)
      throw new ToolError(
        `“${page.title}” is a row of a database. Rows stay in their database; to change one, use update_rows.`,
      );
    const parent = await requireParent(ctx, wanted, "move");
    if (parent.parentType === "database")
      throw new ToolError(
        `“${parent.label}” is a database, which holds rows rather than pages. Pick a page or a teamspace.`,
      );
    await requireParentPermission(
      ctx.actor.user,
      parent.parentType,
      parent.parentId,
      "edit",
      page.workspaceId,
    );
    if (page.parentType === parent.parentType && page.parentId === parent.parentId)
      return { content: `“${page.title}” is already in ${parent.label}.`, detail: "Already there" };
    await movePage(
      page.id,
      { parentType: parent.parentType, parentId: parent.parentId },
      ctx.actor.user.id,
    );
    await invalidateSidebar();
    artifact(ctx, page.kind === "database" ? "database" : "page", page);
    return {
      content: `Moved “${page.title}” to ${parent.label}. Its sub-pages moved with it.`,
      detail: `Moved ${quote(page.title)} to ${quote(parent.label)}`,
    };
  },
};

// ---------------------------------------------------------------------------------------------
// Suggested edits

export const suggestEditsTool: AgentTool = {
  name: "suggest_edits",
  description:
    "Proposes changes to an existing page for the person to review and accept one by one on the page. Nothing changes until they accept. Read the page with block_ids first. kind: replace (a block with new markdown), insert_after (new markdown after a block; no block_id for the top), delete (a block). Add a short note on why when it helps.",
  parameters: {
    type: "object",
    properties: {
      page_id: { type: "string" },
      edits: {
        type: "array",
        maxItems: 30,
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["replace", "insert_after", "delete"] },
            block_id: { type: "string" },
            markdown: { type: "string" },
            note: { type: "string" },
          },
          required: ["kind"],
        },
      },
    },
    required: ["page_id", "edits"],
    additionalProperties: false,
  },
  kind: "read",
  label: () => "Suggesting edits",
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.page_id, "edit");
    if (page.kind !== "page") throw new ToolError(`“${page.title}” has no page body to edit.`);
    const byId = flattenBlocks(
      await pageBlocks(page.id, ctx.actor.user, ctx.workspaceId, (id) => canReachPage(ctx, id)),
    );
    const raw = Array.isArray(args.edits) ? args.edits.slice(0, 30) : [];
    const edits: AiSuggestedEdit[] = [];
    const unknown: string[] = [];
    let incomplete = 0;
    for (const item of raw) {
      const e = item as Record<string, unknown>;
      const kind = str(e.kind, 20) as AiSuggestedEdit["kind"];
      if (!["replace", "insert_after", "delete"].includes(kind)) {
        incomplete++;
        continue;
      }
      const blockId = cleanBlockId(e.block_id);
      const block = blockId ? byId.get(blockId) : null;
      if (blockId && !block) {
        unknown.push(blockId);
        continue;
      }
      const after = kind === "delete" ? "" : str(e.markdown, 20_000);
      if ((!blockId && kind !== "insert_after") || (kind !== "delete" && !after)) {
        incomplete++;
        continue;
      }
      edits.push({
        id: newId(),
        kind,
        blockId,
        before: block ? blockPlainText(block).slice(0, 2000) : "",
        after,
        ...(str(e.note, 300) ? { note: str(e.note, 300) } : {}),
      });
    }
    if (!edits.length)
      throw new ToolError(
        unknown.length
          ? `Those block ids aren’t on “${page.title}”. Read it again with block_ids.`
          : "Give at least one edit with a kind, a block_id and markdown.",
      );
    ctx.emit({ t: "suggest", id: newId(), pageId: page.id, edits });
    return {
      content: `Proposed ${plural(edits.length, "edit")} to “${page.title}”. They wait on the page for the person to accept or reject; do not apply them yourself.${
        unknown.length ? ` Skipped unknown blocks: ${unknown.join(", ")}.` : ""
      }${
        incomplete
          ? ` Skipped ${plural(incomplete, "incomplete edit")} (each needs a kind, a block_id except for insert_after at the top, and markdown except for delete).`
          : ""
      }`,
      detail: `${plural(edits.length, "suggested edit")} to ${quote(page.title)}`,
    };
  },
};

// ---------------------------------------------------------------------------------------------
// Databases

const PROPERTY_TYPES: PropertyTypeId[] = [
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
];

/** Turns `{ "Status": "Done", "Due": "2026-12-01" }` into stored values, by property name. */
async function valuesFromText(
  props: PropertyDTO[],
  input: unknown,
): Promise<{ values: Record<string, unknown>; title: string | null; problems: string[] }> {
  const values: Record<string, unknown> = {};
  const problems: string[] = [];
  let title: string | null = null;
  if (!input || typeof input !== "object") return { values, title, problems };
  for (const [name, raw] of Object.entries(input as Record<string, unknown>)) {
    const prop = props.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    if (!prop) {
      problems.push(`no property “${name}”`);
      continue;
    }
    const text = Array.isArray(raw) ? raw.map(String).join(", ") : raw == null ? "" : String(raw);
    if (prop.type === "title") {
      title = text.slice(0, 300);
      continue;
    }
    const core = propertyType(prop.type);
    if (core.isComputed) {
      problems.push(`“${prop.name}” is computed`);
      continue;
    }
    if (prop.type === "multi_select") {
      const names = text
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      values[prop.id] = names.map(
        (n) =>
          prop.options?.find((o) => o.name.toLowerCase() === n.toLowerCase())?.id ?? `new:${n}`,
      );
      continue;
    }
    const parsed = core.parse(text, prop.config, { options: prop.options });
    if (parsed === undefined)
      problems.push(`couldn’t read “${text.slice(0, 40)}” for ${prop.name}`);
    else values[prop.id] = parsed;
  }
  return { values, title, problems };
}

const propertySpecs = {
  type: "array",
  maxItems: 20,
  items: {
    type: "object",
    properties: {
      name: { type: "string" },
      type: { type: "string", enum: PROPERTY_TYPES },
      options: { type: "array", items: { type: "string" } },
    },
    required: ["name", "type"],
  },
};

/**
 * Creates properties from the model's `{ name, type, options }` specs, in order. Shared by
 * `create_database` and `add_properties`, so both read types and options the same way. A name
 * the database already has (any case) is skipped rather than made again as “Status 2”; so is
 * a spec with no name. `notes` carries what the model should know was adjusted.
 */
async function createProperties(
  databaseId: string,
  input: unknown,
  actorId: string,
  taken: string[],
) {
  const names = new Set(taken.map((n) => n.toLowerCase()));
  const created: { name: string; type: string }[] = [];
  const notes: string[] = [];
  for (const raw of Array.isArray(input) ? input.slice(0, 20) : []) {
    const spec = (raw && typeof raw === "object" ? raw : {}) as {
      name?: unknown;
      type?: unknown;
      options?: unknown;
    };
    const name = str(spec.name, 100);
    if (!name) {
      notes.push("a property with no name was skipped");
      continue;
    }
    if (names.has(name.toLowerCase())) {
      notes.push(`“${name}” already exists, so it was left as it is`);
      continue;
    }
    const known = PROPERTY_TYPES.includes(spec.type as PropertyTypeId);
    const type = known ? (spec.type as PropertyTypeId) : "text";
    if (!known) notes.push(`“${name}”: unknown type, made it text`);
    const choices =
      type === "select" || type === "multi_select" || type === "status"
        ? Array.isArray(spec.options)
          ? (spec.options as unknown[])
              .map((o) => str(o, 100))
              .filter(Boolean)
              .slice(0, 30)
          : []
        : [];
    const options = choices.length
      ? choices.map((n, i) => ({
          name: n,
          ...(type === "status"
            ? {
                group: (i === 0
                  ? "todo"
                  : i === choices.length - 1
                    ? "complete"
                    : "in_progress") as never,
              }
            : {}),
        }))
      : undefined;
    const property = await createProperty({ databaseId, name, type, actorId, options });
    names.add(name.toLowerCase());
    created.push({ name: property.name, type });
  }
  return { created, notes };
}

export const createDatabaseTool: AgentTool = {
  name: "create_database",
  description: `Creates a database (a table) with typed properties and, optionally, its first rows. Property types: ${PROPERTY_TYPES.join(", ")}. Give select, multi_select and status their options. The first column, Name, is always there.`,
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      parent: parentSchema,
      icon: { type: "string" },
      properties: propertySpecs,
      rows: {
        type: "array",
        maxItems: 50,
        description:
          'Each row maps property names to values, e.g. {"Name":"Kickoff","Status":"Done"}.',
        items: { type: "object" },
      },
    },
    required: ["title"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) => `Creating the ${quote(str(args.title, 80) || "new")} database`,
  async run(args, ctx) {
    const title = str(args.title, 300) || "Untitled";
    const parent = await requireParent(ctx, args.parent as never);
    if (parent.parentType === "database")
      throw new ToolError("A database can’t go inside another database. Pick a page instead.");
    const actorId = ctx.actor.user.id;
    const { databaseId } = await createDatabase({
      parentType: parent.parentType,
      parentId: parent.parentId,
      title,
      actorId,
      workspaceId: parent.workspaceId,
      withDefaultProperties: false,
    });
    const icon = emojiIcon(args.icon);
    if (icon) await updatePage(databaseId, { icon }, actorId);
    const made = await createProperties(
      databaseId,
      args.properties,
      actorId,
      (await loadProperties(databaseId)).map((p) => p.name),
    );
    const added = await addRows(databaseId, args.rows, ctx);
    artifact(ctx, "database", { id: databaseId, title, icon });
    const problems = [...made.notes, ...added.problems];
    return {
      content: JSON.stringify({
        id: databaseId,
        title,
        in: parent.label,
        rows: added.count,
        ...(problems.length ? { problems: problems.slice(0, 8) } : {}),
      }),
      detail: `Created ${quote(title)}${added.count ? ` with ${plural(added.count, "row")}` : ""}`,
    };
  },
};

async function addRows(databaseId: string, input: unknown, ctx: ToolContext) {
  const rows = Array.isArray(input) ? input.slice(0, 50) : [];
  if (!rows.length) return { count: 0, problems: [] as string[], ids: [] as string[] };
  const props = await loadProperties(databaseId);
  const problems: string[] = [];
  const ids: string[] = [];
  let failure: unknown = null;
  for (const row of rows) {
    const { values, title, problems: rowProblems } = await valuesFromText(props, row);
    problems.push(...rowProblems);
    try {
      const created = await createRow({
        databaseId,
        actorId: ctx.actor.user.id,
        values,
        title: title ?? "",
        notifyAssignees: true,
      });
      ids.push(created.id);
    } catch (error) {
      if (isAbortLike(error, ctx.signal)) throw error;
      // Earlier rows are already in the database: report what happened instead of an error that
      // would make the model send every row again and duplicate them.
      if (!ids.length) throw error;
      failure = error;
      break;
    }
  }
  if (failure)
    problems.push(
      `only the first ${plural(ids.length, "row")} of ${rows.length} could be added; check the database before adding the rest`,
    );
  return { count: ids.length, problems: [...new Set(problems)], ids };
}

const isAbortLike = (error: unknown, signal: AbortSignal) =>
  signal.aborted || (error as Error)?.name === "AbortError";

export const addRowsTool: AgentTool = {
  name: "add_rows",
  description:
    'Adds rows to a database. Each row maps property names to values as text, e.g. {"Name":"Write brief","Status":"In progress","Due":"2026-12-01"}. Unknown select options are created.',
  parameters: {
    type: "object",
    properties: {
      database_id: { type: "string" },
      rows: { type: "array", maxItems: 50, items: { type: "object" } },
    },
    required: ["database_id", "rows"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) => `Adding ${plural(Array.isArray(args.rows) ? args.rows.length : 0, "row")}`,
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.database_id, "edit");
    if (page.kind !== "database") throw new ToolError(`“${page.title}” is not a database.`);
    const added = await addRows(page.id, args.rows, ctx);
    if (!added.count) throw new ToolError("Give at least one row.");
    artifact(ctx, "database", page);
    return {
      content: JSON.stringify({
        added: added.count,
        ids: added.ids,
        ...(added.problems.length ? { problems: added.problems.slice(0, 8) } : {}),
      }),
      detail: `Added ${plural(added.count, "row")} to ${quote(page.title)}`,
    };
  },
};

export const addPropertiesTool: AgentTool = {
  name: "add_properties",
  description: `Adds properties (columns) to an existing database. Types: ${PROPERTY_TYPES.join(", ")}. Give select, multi_select and status their options. Properties the database already has are left alone. Fill the new ones in afterwards with update_rows.`,
  parameters: {
    type: "object",
    properties: { database_id: { type: "string" }, properties: propertySpecs },
    required: ["database_id", "properties"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) =>
    `Adding ${plural(Array.isArray(args.properties) ? args.properties.length : 0, "property", "properties")}`,
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.database_id, "edit");
    if (page.kind !== "database") throw new ToolError(`“${page.title}” is not a database.`);
    if (!Array.isArray(args.properties) || !args.properties.length)
      throw new ToolError("Give at least one property with a name and a type.");
    const existing = await loadProperties(page.id);
    const made = await createProperties(
      page.id,
      args.properties,
      ctx.actor.user.id,
      existing.map((p) => p.name),
    );
    if (made.created.length) artifact(ctx, "database", page);
    return {
      content: JSON.stringify({
        added: made.created,
        ...(made.notes.length ? { notes: made.notes.slice(0, 8) } : {}),
      }),
      detail: made.created.length
        ? `Added ${plural(made.created.length, "property", "properties")} to ${quote(page.title)}`
        : "Nothing new to add",
      // Nothing was created: a failure, so it isn't reported to the person as done.
      ...(made.created.length ? {} : { isError: true }),
    };
  },
};

export const updateRowsTool: AgentTool = {
  name: "update_rows",
  description:
    "Changes property values on database rows. Each update names a row id (from query_database) and the values to set, by property name.",
  parameters: {
    type: "object",
    properties: {
      database_id: { type: "string" },
      updates: {
        type: "array",
        maxItems: 50,
        items: {
          type: "object",
          properties: { row_id: { type: "string" }, values: { type: "object" } },
          required: ["row_id", "values"],
        },
      },
    },
    required: ["database_id", "updates"],
    additionalProperties: false,
  },
  kind: "write",
  label: (args) =>
    `Updating ${plural(Array.isArray(args.updates) ? args.updates.length : 0, "row")}`,
  async run(args, ctx) {
    const { page } = await requirePageAccess(ctx, args.database_id, "edit");
    if (page.kind !== "database") throw new ToolError(`“${page.title}” is not a database.`);
    const updates = (Array.isArray(args.updates) ? args.updates.slice(0, 50) : []) as {
      row_id?: unknown;
      values?: unknown;
    }[];
    const rowIds = updates.map((u) => str(u.row_id, 64)).filter(Boolean);
    if (!rowIds.length) throw new ToolError("Give at least one update with a row_id.");
    await requireRowsOf(page.id, rowIds).catch(() => {
      throw new ToolError(`Some of those rows aren’t in “${page.title}”. Query it again for ids.`);
    });
    const props = await loadProperties(page.id);
    const map = new Map(props.map((p) => [p.id, p]));
    const problems: string[] = [];
    let changed = 0;
    for (const update of updates) {
      const rowId = str(update.row_id, 64);
      const access = await requirePageAccess(ctx, rowId, "edit").catch(() => null);
      if (!access) {
        problems.push(`can’t edit row ${rowId}`);
        continue;
      }
      const { values, title, problems: rowProblems } = await valuesFromText(props, update.values);
      problems.push(...rowProblems);
      if (title) await updatePage(rowId, { title }, ctx.actor.user.id);
      if (Object.keys(values).length)
        await updateRowValues(rowId, values, ctx.actor.user.id, { props: map });
      if (title || Object.keys(values).length) changed++;
    }
    return {
      content: `Updated ${plural(changed, "row")} in “${page.title}”.${
        problems.length ? ` Problems: ${[...new Set(problems)].slice(0, 8).join("; ")}.` : ""
      }`,
      detail: `Updated ${plural(changed, "row")}`,
      // Nothing was written: say so as a failure, so it isn't reported to the person as done.
      ...(changed ? {} : { isError: true }),
    };
  },
};
