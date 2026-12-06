import { forbidden, notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { publishBaseDelta } from "@/server/bases/publish";
import { getRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { ruleOf, setRecordRule } from "@/server/bases/restrictions";
import { requireTable } from "@/server/bases/structure";
import { all } from "@/server/db/client";
import { activeMemberIds } from "@/server/tenancy/workspaces";
import { z } from "zod";

const zIds = z.array(z.coerce.number().int().positive()).min(1).max(500);

async function people(ids: string[]) {
  if (!ids.length) return [];
  return (
    await all<{ id: string; name: string; avatar_url: string | null }>(
      "SELECT id, COALESCE(global_name, username) AS name, avatar_url FROM users WHERE id IN (SELECT value FROM json_each(?))",
      [JSON.stringify(ids)],
    )
  ).map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatar_url }));
}

/** Who each record is restricted to: `?ids=1,2,3`. */
export const GET = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "read");
  requireTable(open, tableId);
  const ids = zIds.parse(
    (new URL(request.url).searchParams.get("ids") ?? "").split(",").filter(Boolean),
  );
  const found = await getRecords(open, tableId, ids);
  if (found.length !== new Set(ids).size) throw notFound("Some of these records don’t exist");
  const rules = ids.map((id) => ({ id, rule: ruleOf(open.records, tableId, id) }));
  const everyone = await people([...new Set(rules.flatMap((r) => r.rule?.members ?? []))]);
  return json({
    records: rules.map(({ id, rule }) => ({
      id: String(id),
      mode: rule?.mode ?? "off",
      member: !rule || rule.members.includes(open.userId ?? ""),
      people: everyone.filter((p) => rule?.members.includes(p.id)),
    })),
  });
});

/**
 * Restricts these records to the people named (they become exactly the people on each), or
 * lifts it. Only someone already on a restricted record can change it; whoever does it stays on.
 */
export const PUT = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  const input = await parseBody(
    request,
    z.object({
      ids: zIds,
      mode: z.enum(["off", "hidden", "comment"]),
      members: z.array(z.string().max(64)).max(200).default([]),
    }),
  );
  const ids = [...new Set(input.ids)];
  const found = await getRecords(open, tableId, ids);
  if (found.length !== ids.length) throw notFound("Some of these records don’t exist");
  // All or nothing: a record restricted to other people stops the whole change up front.
  if (
    ids.some((id) => {
      const rule = ruleOf(open.records, tableId, id);
      return !!rule && !rule.members.includes(open.userId ?? "");
    })
  )
    throw forbidden(
      "Some of these records are restricted to other people, so you can’t change them",
    );
  const named = input.members ?? [];
  const active = await activeMemberIds(open.base.workspaceId, named);
  const members = named.filter((m) => active.has(m));
  for (const id of ids)
    await setRecordRule(baseId, tableId, id, { mode: input.mode, members }, open.userId!);
  publishBaseDelta(baseId, open.userId, { scope: tableId, kind: "resync" });
  return json({ ok: true, count: ids.length });
});
