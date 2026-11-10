import { evaluateFilter } from "./filter-eval";
import type { BaseField, FieldType, FilterGroup } from "./types";
import { ValueError, coerceForStorage, isEmptyValue } from "./values";

export type FormFieldConfig = {
  fieldId: string;
  label?: string;
  help?: string;
  required?: boolean;
  defaultValue?: unknown;
  /** Show this question only when earlier answers match. */
  showIf?: FilterGroup | null;
};

export type FormConfig = {
  title: string;
  description?: string;
  cover?: string | null;
  submitLabel?: string;
  thankYou?: string;
  redirectUrl?: string | null;
  accepting: boolean;
  allowPrefill: boolean;
  requireLogin: boolean;
  fields: FormFieldConfig[];
};

export type FormDTO = {
  id: string;
  tableId: string;
  name: string;
  config: FormConfig;
  token: string;
  url: string;
  createdAt: string;
  updatedAt: string;
};

/** Field types a public form can ask for. */
export const FORM_FIELD_TYPES: ReadonlySet<FieldType> = new Set<FieldType>([
  "text",
  "long_text",
  "number",
  "currency",
  "percent",
  "checkbox",
  "single_select",
  "multi_select",
  "date",
  "email",
  "url",
  "phone",
  "rating",
]);

export type PublicFormField = {
  fieldId: string;
  type: FieldType;
  label: string;
  help: string;
  required: boolean;
  defaultValue: unknown;
  showIf: FilterGroup | null;
  config: Pick<BaseField["config"], "options" | "precision" | "symbol" | "max" | "includeTime">;
};

export type PublicForm = {
  title: string;
  description: string;
  cover: string | null;
  submitLabel: string;
  thankYou: string;
  redirectUrl: string | null;
  allowPrefill: boolean;
  fields: PublicFormField[];
};

export function defaultFormConfig(tableName: string, fields: BaseField[]): FormConfig {
  return {
    title: tableName,
    description: "",
    cover: "blue",
    submitLabel: "Submit",
    thankYou: "Thanks for your response.",
    redirectUrl: null,
    accepting: true,
    allowPrefill: false,
    requireLogin: false,
    fields: fields
      .filter((f) => FORM_FIELD_TYPES.has(f.type))
      .slice(0, 12)
      .map((f) => ({ fieldId: f.id, required: false })),
  };
}

export function toPublicForm(config: FormConfig, fields: BaseField[]): PublicForm {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const questions: PublicFormField[] = [];
  for (const q of config.fields) {
    const field = byId.get(q.fieldId);
    if (!field || !FORM_FIELD_TYPES.has(field.type)) continue;
    questions.push({
      fieldId: field.id,
      type: field.type,
      label: q.label?.trim() || field.name,
      help: q.help ?? "",
      required: !!q.required,
      defaultValue: q.defaultValue ?? null,
      showIf: q.showIf ?? null,
      config: {
        options: field.config.options,
        precision: field.config.precision,
        symbol: field.config.symbol,
        max: field.config.max,
        includeTime: field.config.includeTime,
      },
    });
  }
  return {
    title: config.title,
    description: config.description ?? "",
    cover: config.cover ?? null,
    submitLabel: config.submitLabel || "Submit",
    thankYou: config.thankYou || "Thanks for your response.",
    redirectUrl: config.redirectUrl ?? null,
    allowPrefill: !!config.allowPrefill,
    fields: questions,
  };
}

/** Which questions are showing, given the answers so far (in question order). */
export function visibleQuestions(
  form: PublicForm,
  answers: Record<string, unknown>,
  fields: Map<string, BaseField>,
) {
  return form.fields.filter((q) => !q.showIf || evaluateFilter(q.showIf, answers, fields));
}

export type FormValidation = { cells: Record<string, unknown>; errors: Record<string, string> };

/**
 * Validates answers exactly as the server stores them: hidden questions are dropped,
 * required visible ones must be answered, and each value must fit its field type.
 */
export function validateAnswers(
  form: PublicForm,
  fields: BaseField[],
  answers: Record<string, unknown>,
): FormValidation {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const errors: Record<string, string> = {};
  const cells: Record<string, unknown> = {};
  const visible = visibleQuestions(form, answers, byId);
  for (const q of visible) {
    const field = byId.get(q.fieldId);
    if (!field) continue;
    const raw = answers[q.fieldId];
    if (isEmptyValue(raw) && !(field.type === "checkbox" && raw === false)) {
      if (q.required) errors[q.fieldId] = "This question is required";
      if (field.type === "checkbox" && q.required) errors[q.fieldId] = "Please tick this box";
      continue;
    }
    if (field.type === "checkbox" && q.required && raw !== true) {
      errors[q.fieldId] = "Please tick this box";
      continue;
    }
    try {
      coerceForStorage(field, raw);
      cells[q.fieldId] = raw;
    } catch (error) {
      errors[q.fieldId] =
        error instanceof ValueError
          ? error.message.replace(`${field.name}: `, "")
          : "Invalid answer";
    }
  }
  return { cells, errors };
}

/** Values from `?prefill_<Field name>=…` query parameters, as text. */
export function prefillFromQuery(
  form: PublicForm,
  query: Record<string, string | undefined>,
): Record<string, string> {
  if (!form.allowPrefill) return {};
  const out: Record<string, string> = {};
  for (const q of form.fields) {
    const v = query[`prefill_${q.label}`] ?? query[`prefill_${q.fieldId}`];
    if (typeof v === "string" && v.length <= 2000) out[q.fieldId] = v;
  }
  return out;
}
