import type { FieldType } from "@/bases/types";
import { newId } from "@/lib/ids";
import { createRecords, updateRecords } from "./records";
import type { OpenBase } from "./registry";
import { createField, createTable, createView, updateField } from "./structure";

type StarterField = {
  name: string;
  type: FieldType;
  options?: [string, string][];
  config?: Record<string, unknown>;
};

const opts = (list: [string, string][]) =>
  list.map(([name, color]) => ({ id: newId(), name, color }));

async function table(
  open: OpenBase,
  name: string,
  primary: string,
  fields: StarterField[],
  rows: Record<string, unknown>[],
) {
  const t = await createTable(open, { name, primaryName: primary });
  const ids: Record<string, string> = { [primary]: t.primaryFieldId };
  const optionIds: Record<string, Record<string, string>> = {};
  for (const f of fields) {
    const config = { ...(f.config ?? {}), ...(f.options ? { options: opts(f.options) } : {}) };
    const created = await createField(open, t.tableId, { name: f.name, type: f.type, config });
    ids[f.name] = created.id;
    if (created.config.options)
      optionIds[f.name] = Object.fromEntries(created.config.options.map((o) => [o.name, o.id]));
  }
  const cells = rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([name, value]) => {
        const map = optionIds[name];
        if (map && typeof value === "string") return [ids[name]!, map[value] ?? null];
        if (map && Array.isArray(value))
          return [ids[name]!, value.map((v) => map[v as string]).filter(Boolean)];
        return [ids[name]!, value];
      }),
    ),
  );
  if (cells.length) await createRecords(open, t.tableId, cells, { actorId: open.userId });
  return { ...t, ids };
}

/** Creates the first table(s) of a new base. */
export async function starterBase(
  open: OpenBase,
  starter: "blank" | "tasks" | "crm" | "inventory",
) {
  if (starter === "blank") {
    const t = await table(
      open,
      "Table 1",
      "Name",
      [
        { name: "Notes", type: "long_text" },
        {
          name: "Status",
          type: "single_select",
          options: [
            ["Todo", "gray"],
            ["In progress", "blue"],
            ["Done", "green"],
          ],
        },
      ],
      [{ Name: "" }, { Name: "" }, { Name: "" }],
    );
    return t;
  }
  if (starter === "tasks") {
    const t = await table(
      open,
      "Tasks",
      "Task",
      [
        {
          name: "Status",
          type: "single_select",
          options: [
            ["Todo", "gray"],
            ["In progress", "blue"],
            ["Blocked", "red"],
            ["Done", "green"],
          ],
        },
        {
          name: "Priority",
          type: "single_select",
          options: [
            ["Low", "gray"],
            ["Medium", "yellow"],
            ["High", "orange"],
          ],
        },
        { name: "Due", type: "date" },
        { name: "Assignee", type: "user" },
        { name: "Estimate (h)", type: "number", config: { precision: 1 } },
        { name: "Done", type: "checkbox" },
      ],
      [
        {
          Task: "Draft the launch plan",
          Status: "In progress",
          Priority: "High",
          "Estimate (h)": 4,
        },
        { Task: "Review designs", Status: "Todo", Priority: "Medium", "Estimate (h)": 2 },
        { Task: "Ship v1", Status: "Todo", Priority: "High", "Estimate (h)": 8 },
      ],
    );
    await createView(open, t.tableId, {
      name: "Board",
      type: "kanban",
      config: { stackFieldId: t.ids.Status },
    });
    return t;
  }
  if (starter === "crm") {
    const companies = await table(
      open,
      "Companies",
      "Company",
      [
        { name: "Website", type: "url" },
        {
          name: "Industry",
          type: "single_select",
          options: [
            ["Software", "blue"],
            ["Retail", "orange"],
            ["Finance", "green"],
          ],
        },
      ],
      [
        { Company: "Northwind", Website: "https://northwind.example", Industry: "Retail" },
        { Company: "Contoso", Website: "https://contoso.example", Industry: "Software" },
      ],
    );
    const deals = await table(
      open,
      "Deals",
      "Deal",
      [
        {
          name: "Stage",
          type: "single_select",
          options: [
            ["Lead", "gray"],
            ["Qualified", "blue"],
            ["Proposal", "yellow"],
            ["Won", "green"],
            ["Lost", "red"],
          ],
        },
        { name: "Value", type: "currency" },
        { name: "Close date", type: "date" },
        { name: "Owner", type: "user" },
      ],
      [
        { Deal: "Northwind renewal", Stage: "Proposal", Value: 12000 },
        { Deal: "Contoso expansion", Stage: "Qualified", Value: 30000 },
      ],
    );
    const link = await createField(open, deals.tableId, {
      name: "Company",
      type: "link",
      config: { tableId: companies.tableId },
    });
    if (link.config.inverseFieldId)
      await updateField(open, link.config.inverseFieldId, { name: "Deals" });
    await updateRecords(
      open,
      deals.tableId,
      [
        { id: 1, cells: { [link.id]: [1] } },
        { id: 2, cells: { [link.id]: [2] } },
      ],
      { actorId: open.userId },
    );
    await createField(open, companies.tableId, {
      name: "Pipeline value",
      type: "rollup",
      config: { linkFieldId: link.config.inverseFieldId!, fieldId: deals.ids.Value, fn: "sum" },
    });
    await createView(open, deals.tableId, {
      name: "Pipeline",
      type: "kanban",
      config: { stackFieldId: deals.ids.Stage },
    });
    return deals;
  }
  return table(
    open,
    "Products",
    "Product",
    [
      { name: "SKU", type: "text" },
      { name: "In stock", type: "number" },
      { name: "Price", type: "currency" },
      {
        name: "Category",
        type: "single_select",
        options: [
          ["Hardware", "blue"],
          ["Accessories", "purple"],
        ],
      },
      { name: "Reorder", type: "checkbox" },
    ],
    [
      { Product: "Desk lamp", SKU: "LMP-01", "In stock": 42, Price: 39, Category: "Hardware" },
      {
        Product: "Cable kit",
        SKU: "CBL-07",
        "In stock": 3,
        Price: 12,
        Category: "Accessories",
        Reorder: true,
      },
    ],
  );
}
