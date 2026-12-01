"use client";

import { chipVar } from "@/lib/colors";
import { newId } from "@/lib/ids";
import { Button } from "@/ui/button";
import { ColorGrid } from "@/ui/color-picker";
import { Icon } from "@/ui/icon";
import { Plus, Trash2 } from "@/ui/icons";
import type { ReactNode } from "react";
import { formatOperand } from "../filter-labels";
import { countConditions, emptyFilter } from "../filters";
import { type FilterOperator, filterOperatorLabels } from "../properties/registry.types";
import type { DatabaseStore } from "../store";
import { type ColorRule, type FilterGroup, isGroup } from "../types";
import { FilterEditor } from "./filter-editor";
import { propertyIconOf } from "./layout-meta";
import { ChoiceRow, Divider, PanelHeader, SettingRow } from "./settings-rows";

/** "Units sold is greater than or equal to 140", or "… and 2 more" when there are several. */
function describe(
  rule: ColorRule,
  properties: {
    id: string;
    name: string;
    type: string;
    options?: { id: string; name: string }[];
  }[],
): string {
  const count = countConditions(rule.filter);
  const first = rule.filter.conditions.find((c) => !isGroup(c));
  if (!first || isGroup(first)) return count ? `${count} conditions` : "No conditions yet";
  const property = properties.find((p) => p.id === first.property);
  if (!property) return `${count} conditions`;
  const operator = (
    filterOperatorLabels[first.operator as FilterOperator] ?? first.operator
  ).toLowerCase();
  const operand = formatOperand(property, first.value);
  const text = [property.name, operator, operand].filter(Boolean).join(" ");
  return count > 1 ? `${text} +${count - 1}` : text;
}

const NEXT_COLORS = ["green", "yellow", "red", "blue", "purple", "orange", "pink", "gray"];

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="h-3.5 w-3.5 rounded-[4px] shadow-[inset_0_0_0_1px_var(--border)]"
      style={{ background: chipVar(color) }}
    />
  );
}

/** A small stand-in for the table, so the empty panel says what the setting does. */
function Preview() {
  const rows: [string, string, number, string | null][] = [
    ["Keesha", "Miami", 160, "green"],
    ["Rahul", "Orlando", 120, null],
    ["Jackson", "Tampa", 140, "green"],
    ["Marcus", "Tampa", 100, "yellow"],
    ["John", "Miami", 100, "red"],
  ];
  return (
    <div
      aria-hidden
      className="mx-2 mb-2 overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--bg-primary)] text-[11px]"
    >
      {rows.map(([name, office, sold, color]) => (
        <div
          key={name}
          className="flex h-6 items-center border-b border-[var(--border)] px-2 last:border-b-0"
          style={color ? { background: chipVar(color) } : undefined}
        >
          <span className="w-[34%] truncate">{name}</span>
          <span className="w-[34%] truncate text-[var(--text-secondary)]">{office}</span>
          <span className="ml-auto tabular-nums">{sold}</span>
        </div>
      ))}
    </div>
  );
}

export function ColorRulesPanel({
  store,
  onBack,
  onClose,
  onOpenRule,
}: {
  store: DatabaseStore;
  onBack: () => void;
  onClose: () => void;
  onOpenRule: (id: string) => void;
}) {
  const { database, view, updateView } = store;
  if (!database || !view) return null;
  const rules = view.options.colorRules ?? [];

  const add = () => {
    const rule: ColorRule = {
      id: newId(),
      filter: emptyFilter(),
      color: NEXT_COLORS[rules.length % NEXT_COLORS.length]!,
      propertyId: null,
    };
    void updateView({ options: { colorRules: [...rules, rule] } });
    onOpenRule(rule.id);
  };

  return (
    <div className="flex flex-col">
      <PanelHeader title="Conditional color" onBack={onBack} onClose={onClose} />
      {rules.length ? (
        <>
          {rules.map((rule) => {
            const target = rule.propertyId
              ? (database.properties.find((p) => p.id === rule.propertyId)?.name ?? "Property")
              : "Whole row";
            const count = countConditions(rule.filter);
            return (
              <SettingRow
                key={rule.id}
                icon={<Swatch color={rule.color} />}
                label={describe(rule, database.properties)}
                value={rule.propertyId ? target : "Row"}
                onClick={() => onOpenRule(rule.id)}
              />
            );
          })}
          <Divider />
          <div className="p-1">
            <Button variant="subtle" size="sm" className="w-full" onClick={add}>
              <Plus size={14} /> New color setting
            </Button>
          </div>
          <p className="px-2.5 pb-2 pt-1 text-[12px] leading-[16px] text-[var(--text-tertiary)] [text-wrap:pretty]">
            The first setting that matches colors the row. Settings are checked in the order listed.
          </p>
        </>
      ) : (
        <>
          <Preview />
          <p className="px-3 pb-3 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            Customize page colors to easily distinguish categories, highlight overdue events, and
            bring clarity to your work.
          </p>
          <div className="px-2 pb-2">
            <Button variant="primary" className="w-full" onClick={add}>
              <Plus size={14} /> New color setting
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

export function ColorRulePanel({
  store,
  ruleId,
  onBack,
  onClose,
}: {
  store: DatabaseStore;
  ruleId: string;
  onBack: () => void;
  onClose: () => void;
}) {
  const { database, view, updateView } = store;
  if (!database || !view) return null;
  const rules = view.options.colorRules ?? [];
  const rule = rules.find((r) => r.id === ruleId);
  if (!rule) return null;

  const update = (patch: Partial<ColorRule>) =>
    updateView({
      options: { colorRules: rules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)) },
    });

  const ruleStore = {
    database,
    view: { filter: rule.filter, sorts: [] },
    updateView: async (patch: { filter?: FilterGroup | null }) => {
      if (patch.filter !== undefined) await update({ filter: patch.filter ?? emptyFilter() });
    },
  } as unknown as DatabaseStore;

  const targets: { value: string; label: string; icon?: ReactNode }[] = [
    { value: "row", label: "Whole row" },
    ...database.properties.map((p) => ({
      value: p.id,
      label: p.name,
      icon: <Icon name={propertyIconOf(p)} size={14} />,
    })),
  ];

  return (
    <div className="flex flex-col">
      <PanelHeader title="Color setting" onBack={onBack} onClose={onClose} />
      <ChoiceRow
        label="Color"
        value={rule.propertyId ?? "row"}
        options={targets}
        onChange={(next) => void update({ propertyId: next === "row" ? null : next })}
      />
      <div className="px-1">
        <ColorGrid value={rule.color} onSelect={(color) => void update({ color })} />
      </div>
      <Divider />
      <div className="px-2 pb-1 pt-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
        When
      </div>
      <div className="-mx-1 border-t border-[var(--border)]">
        <FilterEditor store={ruleStore} />
      </div>
      <Divider />
      <SettingRow
        icon={<Trash2 size={15} />}
        label="Delete setting"
        chevron={false}
        destructive
        onClick={() => {
          void updateView({ options: { colorRules: rules.filter((r) => r.id !== ruleId) } });
          onBack();
        }}
      />
    </div>
  );
}
