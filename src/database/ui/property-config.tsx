"use client";

import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { ColorGrid } from "@/ui/color-picker";
import { Input, Select, Switch } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { GripVertical, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { rollupFunctions } from "../properties/rollup";
import type { DatabaseStore } from "../store";
import { aggregationLabels } from "../types";
import type { PropertyDTO } from "../types";
import { FormulaEditor } from "./formula-editor";

export function PropertyConfigEditor({
  property,
  store,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
}) {
  const { database, refresh } = store;
  const config = property.config ?? {};

  const patch = async (next: Record<string, unknown>) => {
    await apiPatch(`/api/properties/${property.id}`, { config: next });
    refresh();
  };

  if (property.type === "number")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <Select
          value={config.format ?? "number"}
          onValueChange={(format) => patch({ format })}
          options={[
            { value: "number", label: "Number" },
            { value: "number_with_commas", label: "Number with commas" },
            { value: "percent", label: "Percent" },
            { value: "currency_gbp", label: "Pound (GBP)" },
            { value: "currency_usd", label: "Dollar (USD)" },
            { value: "currency_eur", label: "Euro (EUR)" },
            { value: "currency_jpy", label: "Yen (JPY)" },
            { value: "ratio", label: "Ratio" },
          ]}
        />
        <Select
          value={config.showAs ?? "number"}
          onValueChange={(showAs) => patch({ showAs })}
          options={[
            { value: "number", label: "Show as number" },
            { value: "bar", label: "Show as bar" },
            { value: "ring", label: "Show as ring" },
          ]}
        />
        {config.showAs !== "number" ? (
          <Input
            type="number"
            placeholder="Divide by"
            defaultValue={config.divideBy ?? 100}
            onBlur={(e) => patch({ divideBy: Number(e.target.value) })}
          />
        ) : null}
      </div>
    );

  if (["select", "multi_select", "status"].includes(property.type))
    return <OptionsEditor property={property} store={store} />;

  if (property.type === "date")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <Select
          value={config.dateFormat ?? "day_month_year"}
          onValueChange={(dateFormat) => patch({ dateFormat })}
          options={[
            { value: "relative", label: "Relative" },
            { value: "day_month_year", label: "DD/MM/YYYY" },
            { value: "month_day_year", label: "MM/DD/YYYY" },
            { value: "year_month_day", label: "YYYY/MM/DD" },
            { value: "full", label: "Full date" },
          ]}
        />
        <Select
          value={config.timeFormat ?? "24"}
          onValueChange={(timeFormat) => patch({ timeFormat })}
          options={[
            { value: "12", label: "12 hour" },
            { value: "24", label: "24 hour" },
          ]}
        />
      </div>
    );

  if (property.type === "person")
    return (
      <div className="flex w-[240px] flex-col gap-2 p-2">
        <Select
          value={config.limit ?? "multiple"}
          onValueChange={(limit) => patch({ limit })}
          options={[
            { value: "single", label: "Allow one person" },
            { value: "multiple", label: "Allow multiple people" },
          ]}
        />
        <label className="flex items-center justify-between text-[13px]">
          Notify when assigned
          <Switch
            checked={config.notifyOnAssign !== false}
            onCheckedChange={(v) => patch({ notifyOnAssign: v })}
          />
        </label>
      </div>
    );

  if (property.type === "relation")
    return <RelationConfig property={property} store={store} onPatch={patch} />;

  if (property.type === "rollup")
    return <RollupConfig property={property} store={store} onPatch={patch} />;

  if (property.type === "formula") return <FormulaEditor property={property} store={store} />;

  if (property.type === "unique_id")
    return (
      <div className="w-[240px] p-2">
        <Input
          placeholder="Prefix, e.g. TASK"
          defaultValue={config.prefix ?? ""}
          onBlur={(e) => patch({ prefix: e.target.value })}
        />
      </div>
    );

  if (property.type === "url")
    return (
      <div className="w-[240px] p-2">
        <label className="flex items-center justify-between text-[13px]">
          Show full URL
          <Switch
            checked={config.showFullUrl !== false}
            onCheckedChange={(v) => patch({ showFullUrl: v })}
          />
        </label>
      </div>
    );

  return (
    <div className="w-[240px] p-2">
      <Input
        placeholder="Description"
        defaultValue={property.description ?? ""}
        onBlur={async (e) => {
          await apiPatch(`/api/properties/${property.id}`, { description: e.target.value });
          refresh();
        }}
      />
    </div>
  );
}

function OptionsEditor({ property, store }: { property: PropertyDTO; store: DatabaseStore }) {
  const { refresh } = store;
  const [newName, setNewName] = useState("");
  const options = property.options ?? [];
  const isStatus = property.type === "status";

  const groups = isStatus
    ? ([
        { key: "todo", label: "To-do" },
        { key: "in_progress", label: "In progress" },
        { key: "complete", label: "Complete" },
      ] as const)
    : ([{ key: "all", label: "Options" }] as const);

  return (
    <div className="w-[280px] p-2">
      {groups.map((group) => (
        <div key={group.key} className="mb-2">
          <div className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
            {group.label}
          </div>
          {options
            .filter((o) => (isStatus ? (o.group ?? "todo") === group.key : true))
            .map((option) => (
              <div key={option.id} className="group flex items-center gap-1 py-0.5">
                <GripVertical size={13} className="shrink-0 text-[var(--text-quaternary)]" />
                <Popover>
                  <PopoverTrigger asChild>
                    <button type="button">
                      <Chip color={option.color}>{option.name}</Chip>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[220px] p-2">
                    <Input
                      defaultValue={option.name}
                      onBlur={async (e) => {
                        await apiPatch(`/api/properties/${property.id}/options/${option.id}`, {
                          name: e.target.value,
                        });
                        refresh();
                      }}
                    />
                    <ColorGrid
                      value={option.color}
                      onSelect={async (color) => {
                        await apiPatch(`/api/properties/${property.id}/options/${option.id}`, {
                          color,
                        });
                        refresh();
                      }}
                    />
                    {isStatus ? (
                      <Select
                        className="mt-1 w-full"
                        value={option.group ?? "todo"}
                        onValueChange={async (g) => {
                          await apiPatch(`/api/properties/${property.id}/options/${option.id}`, {
                            group: g,
                          });
                          refresh();
                        }}
                        options={[
                          { value: "todo", label: "To-do" },
                          { value: "in_progress", label: "In progress" },
                          { value: "complete", label: "Complete" },
                        ]}
                      />
                    ) : null}
                  </PopoverContent>
                </Popover>
                <button
                  type="button"
                  className="ml-auto opacity-0 transition-opacity group-hover:opacity-60"
                  aria-label="Delete option"
                  onClick={async () => {
                    const usage = await apiGet<{ count: number }>(
                      `/api/properties/${property.id}/options/${option.id}/usage`,
                    );
                    if (
                      usage.count > 0 &&
                      !confirm(`This option is used by ${usage.count} rows. Delete it?`)
                    )
                      return;
                    await apiDelete(`/api/properties/${property.id}/options/${option.id}`);
                    refresh();
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
        </div>
      ))}
      <form
        className="flex gap-1"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!newName.trim()) return;
          await apiPost(`/api/properties/${property.id}/options`, { name: newName.trim() });
          setNewName("");
          refresh();
        }}
      >
        <Input
          placeholder="Add an option"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <Button size="sm" variant="subtle" type="submit">
          <Plus size={14} />
        </Button>
      </form>
    </div>
  );
}

function RelationConfig({
  property,
  store,
  onPatch,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
  onPatch: (next: Record<string, unknown>) => Promise<void>;
}) {
  const [databases, setDatabases] = useState<{ id: string; title: string }[]>([]);
  const config = property.config ?? {};

  return (
    <div className="flex w-[260px] flex-col gap-2 p-2">
      <Select
        value={config.targetDatabaseId ?? ""}
        onValueChange={(targetDatabaseId) => onPatch({ targetDatabaseId })}
        placeholder="Choose a database"
        options={databases.map((d) => ({ value: d.id, label: d.title || "Untitled" }))}
      />
      <Button
        size="sm"
        variant="subtle"
        onClick={async () => {
          const res = await apiGet<{ databases: { id: string; title: string }[] }>(
            "/api/databases",
          );
          setDatabases(res.databases);
        }}
      >
        Load databases
      </Button>
      <label className="flex items-center justify-between text-[13px]">
        Show on the related database
        <Switch checked={!!config.twoWay} onCheckedChange={(v) => onPatch({ twoWay: v })} />
      </label>
      <Select
        value={config.limit ?? "multiple"}
        onValueChange={(limit) => onPatch({ limit })}
        options={[
          { value: "single", label: "Allow one page" },
          { value: "multiple", label: "Allow multiple pages" },
        ]}
      />
    </div>
  );
}

function RollupConfig({
  property,
  store,
  onPatch,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
  onPatch: (next: Record<string, unknown>) => Promise<void>;
}) {
  const { database } = store;
  const [targetProps, setTargetProps] = useState<PropertyDTO[]>([]);
  const config = property.config ?? {};
  const relations = database?.properties.filter((p) => p.type === "relation") ?? [];

  return (
    <div className="flex w-[260px] flex-col gap-2 p-2">
      <Select
        value={config.relationPropertyId ?? ""}
        onValueChange={async (relationPropertyId) => {
          await onPatch({ relationPropertyId });
          const relation = relations.find((r) => r.id === relationPropertyId);
          if (relation?.config?.targetDatabaseId) {
            const res = await apiGet<{ properties: PropertyDTO[] }>(
              `/api/databases/${relation.config.targetDatabaseId}/properties`,
            );
            setTargetProps(res.properties);
          }
        }}
        placeholder="Relation"
        options={relations.map((r) => ({ value: r.id, label: r.name }))}
      />
      <Select
        value={config.targetPropertyId ?? ""}
        onValueChange={(targetPropertyId) => onPatch({ targetPropertyId })}
        placeholder="Property"
        options={targetProps.map((p) => ({ value: p.id, label: p.name }))}
      />
      <Select
        value={config.function ?? "count_all"}
        onValueChange={(fn) => onPatch({ function: fn })}
        options={rollupFunctions.map((fn) => ({
          value: fn,
          label:
            (aggregationLabels as Record<string, string>)[fn] ??
            fn.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
        }))}
      />
    </div>
  );
}
