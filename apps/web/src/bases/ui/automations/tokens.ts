import type { Step, Trigger } from "../../automations";
import type { BaseField, BaseTable } from "../../types";

export type Token = { label: string; path: string; group: string };

const recordTokens = (prefix: string, group: string, fields: BaseField[]): Token[] => [
  { label: "Record id", path: `${prefix}.id`, group },
  ...fields
    .filter((f) => f.type !== "button")
    .map((f) => ({ label: f.name, path: `${prefix}.${f.name}`, group })),
];

/** Tokens a step can use: the trigger's data and every earlier step's output. */
export function tokensFor(input: {
  trigger: Trigger;
  steps: Step[];
  before: string;
  fieldsOf: (tableId: string) => BaseField[];
  tables: BaseTable[];
  formTable: (formId: string) => string | null;
  inRepeat: boolean;
}): Token[] {
  const out: Token[] = [];
  const t = input.trigger;
  const triggerTable =
    "tableId" in t ? t.tableId : t.type === "form_submitted" ? input.formTable(t.formId) : null;
  if (triggerTable)
    out.push(...recordTokens("trigger.record", "Trigger record", input.fieldsOf(triggerTable)), {
      label: "Table name",
      path: "trigger.table",
      group: "Trigger record",
    });
  if (t.type === "webhook")
    out.push(
      { label: "Body", path: "trigger.body", group: "Webhook" },
      { label: "Body field…", path: "trigger.body.name", group: "Webhook" },
      { label: "Query", path: "trigger.query", group: "Webhook" },
    );
  if (t.type === "schedule") out.push({ label: "Run time", path: "trigger.at", group: "Schedule" });
  out.push(
    { label: "Now", path: "now", group: "General" },
    { label: "Base name", path: "base", group: "General" },
  );
  if (input.inRepeat)
    out.push(
      { label: "Current item", path: "item", group: "Repeat" },
      { label: "Current item field…", path: "item.Name", group: "Repeat" },
      { label: "Index", path: "index", group: "Repeat" },
    );
  const walk = (steps: Step[]): boolean => {
    for (const s of steps) {
      if (s.id === input.before) return true;
      const group = `${s.name || s.id}`;
      if (s.type === "create_record")
        out.push(
          { label: "New record id", path: `steps.${s.id}.id`, group },
          ...recordTokens(`steps.${s.id}.record`, group, input.fieldsOf(s.tableId)),
        );
      if (s.type === "update_record")
        out.push({ label: "Updated records", path: `steps.${s.id}.records`, group });
      if (s.type === "find_records") {
        out.push(
          { label: "Records found", path: `steps.${s.id}.records`, group },
          { label: "Number found", path: `steps.${s.id}.count`, group },
          { label: "Ids", path: `steps.${s.id}.ids`, group },
          ...recordTokens(`steps.${s.id}.first`, `${group} · first`, input.fieldsOf(s.tableId)),
        );
      }
      if (s.type === "http")
        out.push(
          { label: "Status", path: `steps.${s.id}.status`, group },
          { label: "Response body", path: `steps.${s.id}.body`, group },
        );
      if (s.type === "set_vars")
        for (const v of s.vars)
          out.push({ label: v.name, path: `vars.${v.name}`, group: "Variables" });
      if (s.type === "branch") {
        for (const b of s.branches) if (walk(b.steps)) return true;
        if (walk(s.otherwise)) return true;
      }
      if (s.type === "repeat" && walk(s.steps)) return true;
    }
    return false;
  };
  walk(input.steps);
  return out;
}
