import type { AutomationInput, Step } from "../../automations";
import type { BaseField, BaseTable } from "../../types";

export type Starter = {
  id: string;
  name: string;
  description: string;
  build: (ctx: { table: BaseTable; fields: BaseField[]; userId: string }) => AutomationInput;
};

const pick = (fields: BaseField[], type: BaseField["type"]) => fields.find((f) => f.type === type);

export const STARTERS: Starter[] = [
  {
    id: "notify-new",
    name: "Tell me about new records",
    description: "Send an Easel notification whenever a record is added.",
    build: ({ table, fields, userId }) => ({
      name: `New ${table.name} records`,
      trigger: { type: "record_created", tableId: table.id },
      steps: [
        {
          id: "notify",
          type: "notify",
          userIds: [userId],
          message: `New record in ${table.name}: {{trigger.record.${fields.find((f) => f.id === table.primaryFieldId)?.name ?? "id"}}}`,
        },
      ],
    }),
  },
  {
    id: "discord-status",
    name: "Post to Discord when a status changes",
    description:
      "Watch a single select field and post the new value to the workspace's Discord channel.",
    build: ({ table, fields }) => {
      const status = pick(fields, "single_select");
      const primary = fields.find((f) => f.id === table.primaryFieldId);
      return {
        name: `${status?.name ?? "Status"} changes`,
        trigger: {
          type: "record_updated",
          tableId: table.id,
          fieldIds: status ? [status.id] : undefined,
        },
        steps: [
          {
            id: "post",
            type: "discord",
            target: "workspace",
            message: `**{{trigger.record.${primary?.name ?? "Name"}}}** is now {{trigger.record.${status?.name ?? "Status"}}}`,
          },
        ],
      };
    },
  },
  {
    id: "weekly-digest",
    name: "Weekly summary",
    description: "Every Monday at 9:00, count matching records and send a notification.",
    build: ({ table, userId }) => ({
      name: `Weekly ${table.name} summary`,
      trigger: {
        type: "schedule",
        schedule: {
          kind: "weekly",
          weekdays: [1],
          hour: 9,
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        },
      },
      steps: [
        { id: "find", type: "find_records", tableId: table.id, filter: null, limit: 100 },
        {
          id: "notify",
          type: "notify",
          userIds: [userId],
          message: `${table.name} has {{steps.find.count}} records this week.`,
        },
      ],
    }),
  },
  {
    id: "webhook-create",
    name: "Create records from a webhook",
    description: "Another service posts JSON to a private URL and a record is created.",
    build: ({ table }) => {
      const primary = table.primaryFieldId;
      const steps: Step[] = [
        {
          id: "create",
          type: "create_record",
          tableId: table.id,
          values: primary ? { [primary]: "{{trigger.body.name}}" } : {},
        },
      ];
      return { name: `Webhook to ${table.name}`, trigger: { type: "webhook" }, steps };
    },
  },
  {
    id: "stamp-done",
    name: "Stamp a date when a box is ticked",
    description: "When a checkbox is ticked, fill in a date field with today.",
    build: ({ table, fields }) => {
      const box = pick(fields, "checkbox");
      const date = pick(fields, "date");
      return {
        name: "Stamp completion date",
        trigger: {
          type: "record_matches",
          tableId: table.id,
          filter: { op: "and", conditions: box ? [{ fieldId: box.id, operator: "checked" }] : [] },
        },
        steps: [
          {
            id: "stamp",
            type: "update_record",
            tableId: table.id,
            recordId: "{{trigger.record.id}}",
            values: date ? { [date.id]: "{{now}}" } : {},
          },
        ],
      };
    },
  },
];
