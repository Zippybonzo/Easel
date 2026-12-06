import type { Trigger } from "@/bases/automations";
import { localCached } from "@/server/cache/local";
import type { OpenBase } from "../registry";
import { type AutomationRow, interestKey, listAutomations } from "./store";

export type Interest = {
  /** Enabled automations with a record trigger, by table. */
  byTable: Map<string, { id: string; trigger: Trigger }[]>;
  /** Tables whose updates need before-values (condition and view triggers). */
  transitionTables: Set<string>;
};

/** Which enabled automations care about record writes; cached so writes stay cheap. */
export function interest(open: OpenBase): Promise<Interest> {
  return localCached(interestKey(open.base.id), 15_000, async () => {
    const rows: AutomationRow[] = await listAutomations(open);
    const byTable = new Map<string, { id: string; trigger: Trigger }[]>();
    const transitionTables = new Set<string>();
    for (const row of rows) {
      if (!row.enabled) continue;
      let trigger: Trigger;
      try {
        trigger = JSON.parse(row.trigger) as Trigger;
      } catch {
        continue;
      }
      if (
        trigger.type !== "record_created" &&
        trigger.type !== "record_updated" &&
        trigger.type !== "record_matches" &&
        trigger.type !== "record_enters_view"
      )
        continue;
      const list = byTable.get(trigger.tableId) ?? [];
      list.push({ id: row.id, trigger });
      byTable.set(trigger.tableId, list);
      if (trigger.type === "record_matches" || trigger.type === "record_enters_view")
        transitionTables.add(trigger.tableId);
    }
    return { byTable, transitionTables };
  });
}
