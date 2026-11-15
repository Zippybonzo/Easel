import type { LookupCtx } from "@/database/properties/registry.types";
import type { PropertyDTO } from "@/database/types";
import { NO_ACCESS_TITLE, type PageRef, lookupContext } from "../../../db/queries/lookup";
import { compileFormula } from "../../../formulas";
import { propTypeMap } from "../../../formulas/bridge";
import type { ToolContext } from "../types";
import { canReachPage } from "./access";

/**
 * Relation, rollup and formula values name pages other than the one being read. The app shows
 * them with the person's own permissions; the agent's reach is narrower (the workspace's
 * excluded teamspaces, a custom agent's scope), so a title from a related page the run can’t
 * open must not reach the model through them.
 *
 * `lookupContext` resolves the titles with only the person's permissions. `agentLookup` runs it
 * and then marks every related page `canReachPage` refuses as “No access”, exactly as the app
 * marks one the person can’t open. A rollup (or a formula reading a relation) is worked out
 * over all the pages its relation links, so one that links a page the run can’t open would
 * carry that page’s text; those cells are withheld for the rows concerned.
 */

export const HIDDEN_CELL = "(hidden: linked to pages you can’t open)";

export type AgentLookup = {
  lookup: LookupCtx;
  /** `${rowId}:${propertyId}` of computed cells to show as hidden. */
  hidden: Set<string>;
};

export async function agentLookup(
  ctx: ToolContext,
  rows: { id: string; values: Record<string, unknown> }[],
  props: PropertyDTO[],
): Promise<AgentLookup> {
  const map = new Map(props.map((p) => [p.id, p]));
  const lookup = await lookupContext(
    new Map(rows.map((r) => [r.id, r.values])),
    map,
    ctx.actor.user,
    ctx.workspaceId,
  );
  // The registry's type doesn’t carry `noAccess`, which `fetchPages` does set.
  const pages = (lookup.pages ?? new Map()) as Map<string, PageRef>;
  const reach = new Map<string, boolean>();
  for (const [id, ref] of pages) {
    if (ref.noAccess) continue;
    if (!reach.has(id)) reach.set(id, await canReachPage(ctx, id));
    if (!reach.get(id)) pages.set(id, { id, title: NO_ACCESS_TITLE, icon: null, noAccess: true });
  }

  // Which relation cells link something out of reach, and so which computed cells to withhold.
  const relations = props.filter((p) => p.type === "relation");
  const dependsOn = new Map<string, Set<string>>();
  for (const p of props) {
    if (p.type !== "formula" || typeof p.config?.expression !== "string") continue;
    const compiled = compileFormula(p.config.expression, propTypeMap(props));
    if (compiled.ok) dependsOn.set(p.id, new Set(compiled.compiled.dependencies));
  }
  const hidden = new Set<string>();
  if (relations.length) {
    for (const row of rows) {
      const tainted = new Set<string>();
      for (const rel of relations) {
        const linked = row.values[rel.id];
        if (Array.isArray(linked) && linked.some((id) => pages.get(id)?.noAccess))
          tainted.add(rel.id);
      }
      if (!tainted.size) continue;
      const withheld = new Set<string>();
      for (const p of props)
        if (p.type === "rollup" && tainted.has(String(p.config?.relationPropertyId)))
          withheld.add(p.id);
      // A formula that reads a tainted relation, or a withheld rollup, is withheld too.
      for (const p of props) {
        const reads = dependsOn.get(p.id);
        if (!reads) continue;
        const names = props.filter((x) => reads.has(x.name));
        if (names.some((x) => tainted.has(x.id) || withheld.has(x.id))) withheld.add(p.id);
      }
      for (const id of withheld) hidden.add(`${row.id}:${id}`);
    }
  }
  return { lookup, hidden };
}
