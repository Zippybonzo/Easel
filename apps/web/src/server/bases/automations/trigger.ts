import { MAX_DEPTH, type Trigger } from "@/bases/automations";
import { evaluateFilter } from "@/bases/filter-eval";
import type { BaseField, BaseView, FilterGroup, RecordDTO } from "@/bases/types";
import { type WriteEvent, onBaseWrite } from "../events";
import { getRecords } from "../records";
import type { OpenBase } from "../registry";
import { dispatchRun } from "./dispatch";
import { interest } from "./interest";

/** At most this many records from one write fan out into runs; the rest are skipped. */
export const FANOUT_LIMIT = 50;

export type Fire = { automationId: string; recordId: number };

function triggerFilter(trigger: Trigger, views: BaseView[]): FilterGroup | null {
  if (trigger.type === "record_matches") return trigger.filter;
  if (trigger.type === "record_enters_view")
    return views.find((v) => v.id === trigger.viewId)?.config.filter ?? null;
  return null;
}

/**
 * Decides which automations a write fires. Condition and view triggers fire only on the
 * transition into matching, so editing a record that already matches does nothing.
 */
export function matchTriggers(input: {
  automations: { id: string; trigger: Trigger }[];
  event: Pick<WriteEvent, "kind" | "ids" | "fieldIds" | "depth">;
  before: Map<number, RecordDTO>;
  after: Map<number, RecordDTO>;
  fields: Map<string, BaseField>;
  views: BaseView[];
  me?: string | null;
  now?: Date;
}): Fire[] {
  const { event } = input;
  if ((event.depth ?? 0) >= MAX_DEPTH) return [];
  const fires: Fire[] = [];
  const ids = event.ids.slice(0, FANOUT_LIMIT);
  for (const a of input.automations) {
    const t = a.trigger;
    for (const id of ids) {
      if (event.kind === "created" && t.type === "record_created")
        fires.push({ automationId: a.id, recordId: id });
      else if (event.kind === "updated" && t.type === "record_updated") {
        const watched = t.fieldIds ?? [];
        if (!watched.length || watched.some((f) => event.fieldIds?.includes(f)))
          fires.push({ automationId: a.id, recordId: id });
      } else if (
        (t.type === "record_matches" || t.type === "record_enters_view") &&
        (event.kind === "created" || event.kind === "updated")
      ) {
        const filter = triggerFilter(t, input.views);
        const after = input.after.get(id);
        if (!after) continue;
        const ctx = { me: input.me, now: input.now };
        const nowMatches = evaluateFilter(filter, after.cells, input.fields, ctx);
        if (!nowMatches) continue;
        if (event.kind === "updated") {
          const before = input.before.get(id);
          if (!before || evaluateFilter(filter, before.cells, input.fields, ctx)) continue;
        }
        fires.push({ automationId: a.id, recordId: id });
      }
    }
  }
  return fires;
}

async function onWrite(open: OpenBase, event: WriteEvent): Promise<void> {
  if (event.kind === "deleted") return;
  const found = await interest(open);
  const automations = found.byTable.get(event.tableId);
  if (!automations?.length) return;
  const needsAfter = automations.some(
    (a) => a.trigger.type === "record_matches" || a.trigger.type === "record_enters_view",
  );
  const afterList = needsAfter
    ? await getRecords(open, event.tableId, event.ids.slice(0, FANOUT_LIMIT))
    : [];
  const fires = matchTriggers({
    automations,
    event,
    before: event.before ?? new Map(),
    after: new Map(afterList.map((r) => [r.id, r])),
    fields: new Map(open.schema.fields.map((f) => [f.id, f])),
    views: open.schema.views,
    me: open.userId,
  });
  for (const fire of fires)
    await dispatchRun({
      baseId: open.base.id,
      automationId: fire.automationId,
      trigger: {
        kind: "record",
        tableId: event.tableId,
        recordId: fire.recordId,
        actorId: open.userId,
      },
      depth: event.depth ?? 0,
    });
}

onBaseWrite(onWrite);
