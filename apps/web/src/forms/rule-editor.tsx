"use client";

import type { PropertyDTO } from "@/database/types";
import { Input, Select } from "@/ui/inputs";
import { useFormSchema } from "./schema-context";

/** Dropdowns in the builder's panels are drawn as fields, the same box as the inputs beside them. */
export const PANEL_SELECT_BOX =
  "h-8 justify-between bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)] [&>span:first-child]:min-w-0 [&>span:first-child]:truncate";
export const PANEL_SELECT_CLASS = `${PANEL_SELECT_BOX} w-full`;
export const PANEL_LABEL_CLASS = "text-[12px] font-medium text-[var(--text-tertiary)]";

export const RULE_OPERATORS = [
  { value: "is", label: "is" },
  { value: "is_not", label: "is not" },
  { value: "contains", label: "contains" },
  { value: "is_empty", label: "is empty" },
  { value: "is_not_empty", label: "is answered" },
];

export const operatorLabel = (operator: string) =>
  RULE_OPERATORS.find((o) => o.value === operator)?.label ?? operator;

export const operatorNeedsValue = (operator: string) =>
  !["is_empty", "is_not_empty"].includes(operator);

function choicesFor(property: PropertyDTO | undefined): { value: string; label: string }[] | null {
  if (!property) return null;
  if (["select", "status", "multi_select"].includes(property.type))
    return (property.options ?? []).map((o) => ({ value: o.id, label: o.name }));
  if (property.type === "checkbox")
    return [
      { value: "true", label: "Checked" },
      { value: "false", label: "Unchecked" },
    ];
  return null;
}

export function usePropertyForQuestion(questionId: string): PropertyDTO | undefined {
  const { properties, questions } = useFormSchema();
  const propertyId = questions.find((q) => q.id === questionId)?.propertyId;
  return properties.find((p) => p.id === propertyId);
}

export function ruleValueLabel(value: unknown, property: PropertyDTO | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const choice = choicesFor(property)?.find((c) => c.value === raw);
  return choice?.label ?? raw;
}

export function RuleValueInput({
  questionId,
  value,
  onChange,
}: {
  questionId: string;
  value: unknown;
  onChange: (value: string) => void;
}) {
  const property = usePropertyForQuestion(questionId);
  const choices = choicesFor(property);
  const current = value === null || value === undefined ? "" : String(value);

  if (choices?.length)
    return (
      <Select
        className={`${PANEL_SELECT_BOX} min-w-0 flex-1`}
        value={current}
        onValueChange={onChange}
        placeholder="Choose an answer"
        options={choices}
      />
    );

  return (
    <Input
      placeholder="Value"
      aria-label="Value to compare with"
      className="min-w-0 flex-1"
      defaultValue={current}
      onBlur={(e) => onChange(e.target.value)}
    />
  );
}
