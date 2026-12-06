import type { PropertyTypeId } from "@/database/properties/registry.types";

/**
 * AI autofill: a property that fills itself in from the rest of its row. The setting lives in
 * the property's own config (`config.ai`), so it travels with the property through duplicate,
 * templates and exports, and a database with no AI properties carries nothing extra.
 */

export const AUTOFILL_KINDS = [
  "summary",
  "keywords",
  "categorize",
  "sentiment",
  "translate",
  "extract",
  "custom",
] as const;
export type AutofillKind = (typeof AUTOFILL_KINDS)[number];

export type AutofillConfig = {
  kind: AutofillKind;
  /** What to write, in the builder's words. Required for extract and custom. */
  prompt?: string;
  /** Target language for translate. */
  language?: string;
  /** Fill again a few minutes after the row changes. Off means only when someone asks. */
  auto?: boolean;
  /** Select and multi-select: let AI add options that do not exist yet. */
  allowNewOptions?: boolean;
};

/** Property types that can be autofilled. Everything else either computes itself or is a person's call. */
export const AUTOFILL_TYPES: PropertyTypeId[] = [
  "text",
  "select",
  "multi_select",
  "number",
  "checkbox",
  "date",
  "url",
];

export const AUTOFILL_KIND_META: Record<
  AutofillKind,
  { label: string; hint: string; types: PropertyTypeId[]; needsPrompt?: boolean }
> = {
  summary: {
    label: "Summary",
    hint: "A short summary of the page.",
    types: ["text"],
  },
  keywords: {
    label: "Keywords",
    hint: "The topics the page is about, as tags.",
    types: ["multi_select", "text"],
  },
  categorize: {
    label: "Categorise",
    hint: "Picks the option that fits best.",
    types: ["select", "multi_select"],
  },
  sentiment: {
    label: "Sentiment",
    hint: "Positive, neutral or negative.",
    types: ["select", "text"],
  },
  translate: {
    label: "Translation",
    hint: "The page's title and summary in another language.",
    types: ["text"],
  },
  extract: {
    label: "Extract",
    hint: "Pulls one fact out of the page: a date, an amount, a link, a yes or no.",
    types: ["text", "number", "date", "url", "checkbox", "select"],
    needsPrompt: true,
  },
  custom: {
    label: "Custom",
    hint: "Your own instruction for what goes here.",
    types: ["text", "select", "multi_select", "number", "checkbox", "date", "url"],
    needsPrompt: true,
  },
};

export const kindsForType = (type: PropertyTypeId): AutofillKind[] =>
  AUTOFILL_KINDS.filter((kind) => AUTOFILL_KIND_META[kind].types.includes(type));

export const canAutofill = (type: PropertyTypeId): boolean => AUTOFILL_TYPES.includes(type);

/** The property's autofill setting, or null when it has none (or a broken one). */
export function autofillOf(property: {
  type: PropertyTypeId;
  config?: Record<string, any> | null;
}): AutofillConfig | null {
  const raw = property.config?.ai;
  if (!raw || typeof raw !== "object" || !canAutofill(property.type)) return null;
  const kind = raw.kind as AutofillKind;
  if (!AUTOFILL_KINDS.includes(kind) || !AUTOFILL_KIND_META[kind].types.includes(property.type))
    return null;
  return {
    kind,
    prompt: typeof raw.prompt === "string" ? raw.prompt.slice(0, 1000) : undefined,
    language: typeof raw.language === "string" ? raw.language.slice(0, 40) : undefined,
    auto: raw.auto === true,
    allowNewOptions: raw.allowNewOptions === true,
  };
}

export const SENTIMENT_OPTIONS = ["Positive", "Neutral", "Negative"] as const;

export const TRANSLATE_LANGUAGES = [
  "English",
  "Spanish",
  "French",
  "German",
  "Italian",
  "Portuguese",
  "Dutch",
  "Polish",
  "Swedish",
  "Ukrainian",
  "Turkish",
  "Arabic",
  "Hindi",
  "Indonesian",
  "Vietnamese",
  "Thai",
  "Chinese (Simplified)",
  "Chinese (Traditional)",
  "Japanese",
  "Korean",
] as const;
