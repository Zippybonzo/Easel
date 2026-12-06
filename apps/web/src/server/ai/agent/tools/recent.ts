import { all } from "../../../db/client";
import { chunked, placeholders } from "../../../db/in-list";
import { visibleUpdates } from "../../../db/queries/updates";
import { filterVisiblePageIds } from "../../../permissions/resolve";
import { getWorkspaceById } from "../../../tenancy/workspaces";
import type { AgentTool, ToolContext } from "../types";
import { type PageRef, ToolError, inScope, pageUrl, requirePageAccess } from "./access";
import { usableTeamspaceIds } from "./people";

/**
 * What changed lately. `recent_activity` lists the pages and database rows that were created or
 * edited in the last few days, newest first, with who did it and when, so the agent can answer
 * "catch me up", "what did Sam work on this week" and "what changed in Marketing".
 *
 * Two sources are merged by page. The page table says which pages were edited (body edits are not
 * activity entries, so this is the only place they show) and by whom last. The workspace's
 * activity log, read through `visibleUpdates` exactly as the Updates feed reads it, adds what the
 * page row can't say: renames, moves, Trash, property changes on rows, comments.
 *
 * Every page that comes out has passed the same checks as any other tool: the person must be
 * able to open it (the Updates feed already reads past what they can't), it must not be in a
 * teamspace the workspace excluded from AI, and for a scoped agent it must be inside the scope.
 * A page that fails a check is left out as if it had not changed, never named or counted.
 */

const DEFAULT_DAYS = 7;
const MAX_DAYS = 30;
const MAX_ITEMS = 40;
/** Pages looked at before giving up on finding more; keeps one call bounded on a busy workspace. */
const MAX_CANDIDATES = 300;
const ACTIVITY_PAGES = 4;
const DAY_MS = 86_400_000;
/** An edit this soon after creation is the page being written, not a later change. */
const WRITING_WINDOW_MS = 10 * 60_000;

const str = (v: unknown, max = 2000): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The activity kinds that say something happened to a page's content or place. */
const KIND_LABEL: Record<string, string> = {
  "page.created": "created",
  "page.renamed": "renamed",
  "page.moved": "moved",
  "page.archived": "moved to Trash",
  "page.restored": "restored from Trash",
  "page.published": "published",
  "property.changed": "changed properties",
  "comment.created": "commented",
  "form.submitted": "received a form response",
  "file.uploaded": "added a file",
  "version.restored": "restored an earlier version",
};

type PageRow = {
  id: string;
  title: string | null;
  first_line: string | null;
  kind: string;
  database_id: string | null;
  teamspace_id: string | null;
  archived: number;
  created_by: string | null;
  created_at: string;
  last_edited_by: string | null;
  last_edited_at: string | null;
};

type Change = {
  page: PageRow;
  at: string;
  actorId: string | null;
  what: Set<string>;
};

const PAGE_COLUMNS = `p.id, p.title, p.first_line, p.kind, p.database_id, p.teamspace_id, p.archived,
  p.created_by, p.created_at, p.last_edited_by, p.last_edited_at`;

/** A person by id, username or name, resolved the way `notify` resolves one. */
async function resolvePerson(ctx: ToolContext, text: string): Promise<string> {
  const who = text.replace(/^@/, "").toLowerCase();
  const people = await all<{ id: string; username: string; global_name: string | null }>(
    `SELECT u.id, u.username, u.global_name FROM workspace_members m JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = ? AND m.status = 'active'
       AND (u.id = ? OR lower(u.username) = ? OR lower(u.global_name) = ? OR lower(u.global_name) LIKE ? ESCAPE '\\')
     LIMIT 8`,
    [ctx.workspaceId, text, who, who, `${escapeLike(who)}%`],
  );
  const exact = people.filter(
    (p) =>
      p.id === text || p.username.toLowerCase() === who || p.global_name?.toLowerCase() === who,
  );
  const found = exact.length === 1 ? exact : people;
  if (!found.length) throw new ToolError(`No one called “${text}” is in this workspace.`);
  if (found.length > 1)
    throw new ToolError(
      `More than one person matches: ${found.map((p) => p.global_name || p.username).join(", ")}. Use their full name or find_people.`,
    );
  return found[0]!.id;
}

/** A teamspace by id or name among those this run may use. */
async function resolveTeamspace(ctx: ToolContext, text: string): Promise<string> {
  const usable = await usableTeamspaceIds(ctx);
  const rows = (
    await all<{ id: string; name: string }>(
      "SELECT id, name FROM teamspaces WHERE workspace_id = ? AND archived = 0",
      [ctx.workspaceId],
    )
  ).filter((r) => usable.has(r.id));
  const lower = text.toLowerCase();
  const match =
    rows.find((r) => r.id === text) ?? rows.filter((r) => r.name.toLowerCase() === lower)[0];
  if (!match)
    throw new ToolError("No teamspace with that id or name exists, or you can’t open it.");
  return match.id;
}

/** A page and everything under it (pages, and rows of databases), as an id set. */
async function subtree(ctx: ToolContext, rootId: string): Promise<Set<string>> {
  const rows = await all<{ id: string }>(
    `WITH RECURSIVE tree(id) AS (
       SELECT id FROM pages WHERE id = ? AND workspace_id = ?
       UNION
       SELECT p.id FROM pages p JOIN tree ON p.parent_id = tree.id
       WHERE p.workspace_id = ? AND p.parent_type IN ('page', 'database')
     ) SELECT id FROM tree LIMIT 5000`,
    [rootId, ctx.workspaceId, ctx.workspaceId],
  );
  return new Set(rows.map((r) => r.id));
}

export const recentActivityTool: AgentTool = {
  name: "recent_activity",
  defer: true,
  group: "Reading more",
  summary: "What was created or edited lately, by person, team or page",
  description:
    "Lists pages and database rows created or edited recently (default 7 days, at most 30), newest first, with who changed them and when. Optionally filter by teamspace (id or name), person (name or id) or a page and everything under it. Use for “catch me up”, “what did Sam work on”, “what changed in Marketing”. Then read the pages that matter.",
  parameters: {
    type: "object",
    properties: {
      days: { type: "integer", minimum: 1, maximum: MAX_DAYS, description: "Default 7." },
      teamspace: { type: "string", description: "Teamspace id or name." },
      person: { type: "string", description: "Name, username or id of a member." },
      page_id: { type: "string", description: "Only this page and everything under it." },
    },
    additionalProperties: false,
  },
  kind: "read",
  label: (args) => {
    const days = Math.max(1, Math.min(MAX_DAYS, Math.trunc(Number(args.days)) || DEFAULT_DAYS));
    return `Checking what changed in the last ${days === 1 ? "day" : `${days} days`}`;
  },
  async run(args, ctx) {
    if (ctx.actor.role === "guest") throw new ToolError("Guests can’t use the agent’s tools.");
    const asked = Math.trunc(Number(args.days));
    const days = Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_DAYS) : DEFAULT_DAYS;
    const since = new Date(Date.now() - days * DAY_MS).toISOString();
    const workspace = await getWorkspaceById(ctx.workspaceId);
    if (!workspace) throw new ToolError("This workspace can’t be read right now.");

    const teamspaceId = str(args.teamspace, 120)
      ? await resolveTeamspace(ctx, str(args.teamspace, 120))
      : null;
    const personId = str(args.person, 120) ? await resolvePerson(ctx, str(args.person, 120)) : null;
    let within: Set<string> | null = null;
    let root: string | null = null;
    if (args.page_id) {
      const { page } = await requirePageAccess(ctx, args.page_id, "view", { allowArchived: true });
      root = page.title;
      within = await subtree(ctx, page.id);
    }

    const changes = new Map<string, Change>();
    const note = (page: PageRow, at: string, actorId: string | null, what: string) => {
      const known = changes.get(page.id);
      if (!known) {
        changes.set(page.id, { page, at, actorId, what: new Set([what]) });
        return;
      }
      known.what.add(what);
      if (at > known.at) {
        known.at = at;
        known.actorId = actorId;
      }
    };

    // 1. Pages created or edited in the window. Body edits only ever show here.
    const edited = await all<PageRow>(
      `SELECT ${PAGE_COLUMNS} FROM pages p
       WHERE p.workspace_id = ? AND p.archived = 0 AND p.deleted_permanently_at IS NULL
         AND (p.last_edited_at >= ? OR (p.last_edited_at IS NULL AND p.created_at >= ?))
         ${teamspaceId ? "AND p.teamspace_id = ?" : ""}
       ORDER BY COALESCE(p.last_edited_at, p.created_at) DESC LIMIT ?`,
      [ctx.workspaceId, since, since, ...(teamspaceId ? [teamspaceId] : []), MAX_CANDIDATES],
    );
    for (const p of edited) {
      if (within && !within.has(p.id)) continue;
      const editor = p.last_edited_by ?? p.created_by;
      const at = p.last_edited_at ?? p.created_at;
      if (personId && editor !== personId && p.created_by !== personId) continue;
      if (p.created_at >= since) note(p, p.created_at, p.created_by, "created");
      const rewritten =
        p.last_edited_at &&
        (p.created_at < since ||
          Date.parse(p.last_edited_at) - Date.parse(p.created_at) > WRITING_WINDOW_MS);
      if (rewritten && (!personId || p.last_edited_by === personId))
        note(p, at, p.last_edited_by ?? p.created_by, "edited");
    }

    // 2. The activity log, as the Updates feed reads it (already limited to what the person can open).
    const feed = {
      user: ctx.actor.user,
      workspace: { id: workspace.id, settingsJson: workspace.settingsJson },
      role: ctx.actor.role,
    };
    const entries: {
      page_id: string;
      kind: string;
      actor_id: string | null;
      created_at: string;
    }[] = [];
    let before: string | null = null;
    for (let i = 0; i < ACTIVITY_PAGES; i++) {
      const batch = await visibleUpdates(feed, { limit: 100, before });
      let reachedStart = false;
      for (const e of batch.entries) {
        if (e.created_at < since) {
          reachedStart = true;
          break;
        }
        if (!e.page_id || !KIND_LABEL[e.kind]) continue;
        if (within && !within.has(e.page_id)) continue;
        if (personId && e.actor_id !== personId) continue;
        entries.push({
          page_id: e.page_id,
          kind: e.kind,
          actor_id: e.actor_id,
          created_at: e.created_at,
        });
      }
      before = batch.nextBefore;
      if (reachedStart || !before) break;
    }
    const missing = [...new Set(entries.map((e) => e.page_id))].filter((id) => !changes.has(id));
    const loaded = new Map<string, PageRow>();
    for (const slice of chunked(missing))
      for (const row of await all<PageRow>(
        `SELECT ${PAGE_COLUMNS} FROM pages p WHERE p.workspace_id = ? AND p.id IN (${placeholders(slice)})`,
        [ctx.workspaceId, ...slice],
      ))
        loaded.set(row.id, row);
    for (const e of entries) {
      const page = changes.get(e.page_id)?.page ?? loaded.get(e.page_id);
      if (!page || (teamspaceId && page.teamspace_id !== teamspaceId)) continue;
      note(page, e.created_at, e.actor_id, KIND_LABEL[e.kind]!);
    }

    // 3. Checks, newest first, until the list is full. Nothing that fails is named or counted.
    const ordered = [...changes.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const visible = await filterVisiblePageIds(
      ctx.actor.user,
      ordered.slice(0, MAX_CANDIDATES).map((c) => c.page.id),
    );
    const excluded = new Set(ctx.ai.settings.permissions.excludedTeamspaceIds);
    const kept: Change[] = [];
    let more = false;
    for (const change of ordered) {
      const { page } = change;
      if (!visible.has(page.id)) continue;
      if (page.teamspace_id && excluded.has(page.teamspace_id)) continue;
      if (
        ctx.scope &&
        !(await inScope(ctx, { id: page.id, teamspaceId: page.teamspace_id } as PageRef))
      )
        continue;
      if (kept.length === MAX_ITEMS) {
        more = true;
        break;
      }
      kept.push(change);
    }
    if (!kept.length)
      return {
        content: `Nothing${root ? ` under “${root}”` : ""} has been created or edited in the last ${days === 1 ? "day" : `${days} days`} that you can see.`,
        detail: "No changes",
      };

    // 4. Names for the people and the databases rows belong to.
    const names = new Map<string, string>();
    const actorIds = [...new Set(kept.map((c) => c.actorId).filter((v): v is string => !!v))];
    for (const slice of chunked(actorIds))
      for (const u of await all<{ id: string; username: string; global_name: string | null }>(
        `SELECT id, username, global_name FROM users WHERE id IN (${placeholders(slice)})`,
        slice,
      ))
        names.set(u.id, u.global_name || u.username);
    const databases = new Map<string, string>();
    const databaseIds = [
      ...new Set(kept.map((c) => c.page.database_id).filter((v): v is string => !!v)),
    ];
    for (const slice of chunked(databaseIds))
      for (const d of await all<{ id: string; title: string | null }>(
        `SELECT id, title FROM pages WHERE workspace_id = ? AND id IN (${placeholders(slice)})`,
        [ctx.workspaceId, ...slice],
      ))
        databases.set(d.id, d.title || "Untitled");

    // Their titles and changes are now in front of the model (see `memoryGuard`).
    for (const c of kept) ctx.readPageIds?.add(c.page.id);
    const items = kept.map((c) => {
      const kind = c.page.kind === "database" ? "database" : c.page.database_id ? "row" : "page";
      return {
        id: c.page.id,
        title: c.page.title || c.page.first_line || "Untitled",
        kind,
        ...(c.page.database_id ? { in: databases.get(c.page.database_id) } : {}),
        url: pageUrl(c.page.id),
        by: c.actorId ? (names.get(c.actorId) ?? "someone") : "someone",
        what: [...c.what],
        at: `${c.at.slice(0, 16).replace("T", " ")} UTC`,
        ...(c.page.archived ? { in_trash: true } : {}),
      };
    });
    return {
      content: JSON.stringify({
        since: since.slice(0, 10),
        days,
        changes: items,
        more: more
          ? `More changed than the ${MAX_ITEMS} shown; narrow it by teamspace, person or page.`
          : undefined,
      }),
      detail: `${items.length} ${items.length === 1 ? "change" : "changes"}${more ? "+" : ""}`,
    };
  },
};
