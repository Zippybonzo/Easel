import { csvCell } from "@/bases/csv";
import { valueToText } from "@/bases/values";
import { rateLimited } from "@/lib/errors";
import { route } from "@/server/api/handler";
import { workspaceMembers } from "@/server/bases/automations/people";
import { queryRecords } from "@/server/bases/records";
import { requireBase } from "@/server/bases/registry";
import { fieldsOf } from "@/server/bases/schema";
import { requireTable, requireView } from "@/server/bases/structure";
import { rateLimit } from "@/server/rate-limit";

const PAGE = 1000;
const MAX_ROWS = 200_000;

/** Streams a table (optionally as a view filters, sorts and hides it) as CSV. */
export const GET = route(async (request, { params }) => {
  const { baseId, tableId } = await params;
  const open = await requireBase(baseId, "read");
  const table = requireTable(open, tableId);
  if (!(await rateLimit(`base-export:${open.userId}`, 20, 60)).ok) throw rateLimited();
  const url = new URL(request.url);
  const viewId = url.searchParams.get("viewId");
  const view = viewId ? requireView(open, viewId) : null;
  const hidden = new Set(view?.config.hidden ?? []);
  let fields = fieldsOf(open.schema, tableId).filter(
    (f) => !hidden.has(f.id) && f.type !== "button",
  );
  if (view?.config.order?.length) {
    const order = view.config.order;
    fields = [...fields].sort((a, b) => {
      const ia = order.indexOf(a.id);
      const ib = order.indexOf(b.id);
      return (ia < 0 ? 1e6 + a.position : ia) - (ib < 0 ? 1e6 + b.position : ib);
    });
  }
  const primary = fields.findIndex((f) => f.id === table.primaryFieldId);
  if (primary > 0) fields.unshift(...fields.splice(primary, 1));
  const members = new Map(
    (await workspaceMembers(open.base.workspaceId)).map((m) => [m.id, m.name]),
  );
  const userName = (id: string) => members.get(id) ?? id;
  const byId = new Map(open.schema.fields.map((f) => [f.id, f]));
  const fieldById = (id: string) => byId.get(id);
  const sorts = view?.config.sorts ?? [];
  const filter = view?.config.filter ?? null;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(`﻿${fields.map((f) => csvCell(f.name)).join(",")}\r\n`));
      let after: number | null = sorts.length ? null : 0;
      let offset = 0;
      try {
        for (let sent = 0; sent < MAX_ROWS; ) {
          const page = await queryRecords(open, {
            tableId,
            filter,
            sorts,
            after: sorts.length ? undefined : after,
            offset: sorts.length ? offset : 0,
            limit: PAGE,
            withTotal: false,
            withGroups: false,
          });
          if (!page.records.length) break;
          const lines = page.records.map((r) =>
            fields
              .map((f) => csvCell(valueToText(f, r.cells[f.id], { userName, fieldById })))
              .join(","),
          );
          controller.enqueue(encoder.encode(`${lines.join("\r\n")}\r\n`));
          sent += page.records.length;
          offset += page.records.length;
          after = page.records[page.records.length - 1]!.id;
          if (page.records.length < PAGE) break;
        }
      } catch (error) {
        console.error("base export", error);
      }
      controller.close();
    },
  });
  const name = `${table.name.replace(/[^\w .-]+/g, "_").slice(0, 80) || "table"}.csv`;
  return new Response(stream, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
});
