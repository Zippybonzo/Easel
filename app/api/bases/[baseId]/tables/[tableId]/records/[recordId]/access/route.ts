import { notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { publishBaseDelta } from "@/server/bases/publish";
import { getRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { ruleOf, setRecordRule } from "@/server/bases/restrictions";
import { requireTable } from "@/server/bases/structure";
import { zRecordId } from "@/server/bases/zod";
import { all } from "@/server/db/client";
import { activeMemberIds } from "@/server/tenancy/workspaces";
import { z } from "zod";

/** Who a restricted record is limited to (names and avatars for the access popover). */
export const GET = route(async (_request, { params }) => {
  const { baseId, tableId, recordId } = await params;
  const open = await requireBase(baseId, "read");
  requireTable(open, tableId);
  const id = zRecordId.parse(recordId);
  const [record] = await getRecords(open, tableId, [id]);
  if (!record) throw notFound("Record not found");
  const rule = ruleOf(open.records, tableId, id);
  const people = rule?.members.length
    ? await all<{ id: string; name: string; avatar_url: string | null }>(
        `SELECT id, COALESCE(global_name, username) AS name, avatar_url FROM users WHERE id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(rule.members)],
      )
    : [];
  return json({
    mode: rule?.mode ?? "off",
    member: !!rule && rule.members.includes(open.userId ?? ""),
    people: people.map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatar_url })),
  });
});

/**
 * Restricts a record to the people named (`hidden`: nobody else sees it; `comment`: everyone
 * else reads it, comments and suggests, but can't change it), or lifts that (`off`).
 */
export const PUT = route(async (request, { params }) => {
  const { baseId, tableId, recordId } = await params;
  const open = await requireBase(baseId, "edit");
  requireTable(open, tableId);
  const id = zRecordId.parse(recordId);
  const input = await parseBody(
    request,
    z.object({
      mode: z.enum(["off", "hidden", "comment"]),
      members: z.array(z.string().max(64)).max(200).default([]),
    }),
  );
  const [record] = await getRecords(open, tableId, [id]);
  if (!record) throw notFound("Record not found");
  const named = input.members ?? [];
  const active = await activeMemberIds(open.base.workspaceId, named);
  const rule = await setRecordRule(
    baseId,
    tableId,
    id,
    { mode: input.mode, members: named.filter((m) => active.has(m)) },
    open.userId!,
  );
  // Everyone with the base open refetches: the record appears, disappears or locks for them.
  publishBaseDelta(baseId, open.userId, { scope: tableId, kind: "resync" });
  return json({ mode: rule?.mode ?? "off", members: rule?.members ?? [] });
});
