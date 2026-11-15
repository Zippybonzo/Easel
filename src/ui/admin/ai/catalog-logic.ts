import { blendedPrice, formatContext, formatTokenPrice } from "@/ai/models";
import type { AiCatalogModel, AiModelRef } from "@/ai/types";
import { fuzzyScore } from "@/lib/fuzzy";

/**
 * Everything the model catalog browser does with its list, as pure functions: searching,
 * filtering, sorting, summarising a selection and estimating what a model costs in use. It runs
 * in the browser over the whole catalog (about 370 entries), so nothing here may be slow.
 */

export type PriceBand = "any" | "free" | "low" | "mid" | "high";
export type SortKey = "relevance" | "price-asc" | "price-desc" | "context" | "newest" | "name";

export type CatalogFilters = {
  query: string;
  free: boolean;
  tools: boolean;
  vision: boolean;
  imageOut: boolean;
  reasoning: boolean;
  structured: boolean;
  /** Smallest context window, in tokens. 0 is any. */
  minContext: number;
  price: PriceBand;
  /** Provider ids (the part of the model id before the slash). Empty is every maker. */
  makers: string[];
  /** Only models in the current selection. */
  selectedOnly: boolean;
};

export const NO_FILTERS: CatalogFilters = {
  query: "",
  free: false,
  tools: false,
  vision: false,
  imageOut: false,
  reasoning: false,
  structured: false,
  minContext: 0,
  price: "any",
  makers: [],
  selectedOnly: false,
};

export const CONTEXT_STEPS = [
  { value: 0, label: "Any context" },
  { value: 32_000, label: "32K or more" },
  { value: 128_000, label: "128K or more" },
  { value: 200_000, label: "200K or more" },
  { value: 1_000_000, label: "1M or more" },
] as const;

export const PRICE_BANDS: { value: PriceBand; label: string }[] = [
  { value: "any", label: "Any price" },
  { value: "free", label: "Free" },
  { value: "low", label: "Under $1 per million" },
  { value: "mid", label: "$1 to $10" },
  { value: "high", label: "Over $10" },
];

export const SORTS: { value: SortKey; label: string }[] = [
  { value: "relevance", label: "Best match" },
  { value: "price-asc", label: "Price, low to high" },
  { value: "price-desc", label: "Price, high to low" },
  { value: "context", label: "Largest context" },
  { value: "newest", label: "Newest" },
  { value: "name", label: "Name" },
];

/** Price used for bands and sorting: a typical blend of input and output, free is zero. */
export const priceOf = (m: AiModelRef): number =>
  m.free ? 0 : m.imageOut && !m.completionPrice && m.imagePrice ? m.imagePrice : blendedPrice(m);

export function bandOf(m: AiModelRef): Exclude<PriceBand, "any"> {
  if (m.free) return "free";
  const price = priceOf(m);
  if (price < 1) return "low";
  if (price <= 10) return "mid";
  return "high";
}

/** What a model is searched on, lower-cased once so a keystroke costs a scan, not a rebuild. */
export type Indexed = {
  model: AiCatalogModel;
  name: string;
  maker: string;
  id: string;
  words: string;
};

export function indexCatalog(models: AiCatalogModel[]): Indexed[] {
  return models.map((model) => ({
    model,
    name: model.name.toLowerCase(),
    maker: `${model.providerName} ${model.provider}`.toLowerCase(),
    id: model.id.toLowerCase(),
    words: model.description.toLowerCase(),
  }));
}

/** Score of one search word against one model. Zero means no match. */
function wordScore(word: string, row: Indexed): number {
  let best = 0;
  const name = fuzzyScore(word, row.name);
  if (name > 0) best = Math.max(best, name * 3);
  const id = fuzzyScore(word, row.id);
  if (id > 0) best = Math.max(best, id * 2);
  const maker = fuzzyScore(word, row.maker);
  if (maker > 0) best = Math.max(best, maker * 2);
  // The description is long, so a loose subsequence match would match nearly everything: it only
  // counts when the word is really in there.
  if (word.length >= 3 && row.words.includes(word)) best = Math.max(best, 40);
  return best;
}

/**
 * Every word must match somewhere (name, maker, id or description), in any order, with partial
 * words allowed: "son 5" finds Claude Sonnet 5.5, "gem flash" finds Gemini Flash.
 */
export function searchScore(query: string, row: Indexed): number {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  let total = 0;
  for (const word of words) {
    const score = wordScore(word, row);
    if (score <= 0) return 0;
    total += score;
  }
  return total;
}

export type CatalogResult = { model: AiCatalogModel; score: number };

export function applyFilters(
  rows: Indexed[],
  filters: CatalogFilters,
  selected?: ReadonlySet<string>,
): CatalogResult[] {
  const makers = filters.makers.length ? new Set(filters.makers) : null;
  const out: CatalogResult[] = [];
  for (const row of rows) {
    const m = row.model;
    if (filters.free && !m.free) continue;
    if (filters.tools && !m.tools) continue;
    if (filters.vision && !m.vision) continue;
    if (filters.imageOut && !m.imageOut) continue;
    if (filters.reasoning && !m.reasoning) continue;
    if (filters.structured && !m.structured) continue;
    if (filters.minContext && m.contextLength < filters.minContext) continue;
    if (filters.price !== "any" && bandOf(m) !== filters.price) continue;
    if (makers && !makers.has(m.provider)) continue;
    if (filters.selectedOnly && !selected?.has(m.id)) continue;
    const score = searchScore(filters.query, row);
    if (score <= 0) continue;
    out.push({ model: m, score });
  }
  return out;
}

export function sortResults(
  results: CatalogResult[],
  sort: SortKey,
  hasQuery: boolean,
): CatalogResult[] {
  const byName = (a: CatalogResult, b: CatalogResult) =>
    a.model.name.localeCompare(b.model.name, "en", { numeric: true });
  const list = [...results];
  const key = sort === "relevance" && !hasQuery ? "newest" : sort;
  switch (key) {
    case "relevance":
      return list.sort((a, b) => b.score - a.score || byName(a, b));
    case "price-asc":
      return list.sort((a, b) => priceOf(a.model) - priceOf(b.model) || byName(a, b));
    case "price-desc":
      return list.sort((a, b) => priceOf(b.model) - priceOf(a.model) || byName(a, b));
    case "context":
      return list.sort((a, b) => b.model.contextLength - a.model.contextLength || byName(a, b));
    case "newest":
      return list.sort((a, b) => b.model.created - a.model.created || byName(a, b));
    case "name":
      return list.sort(byName);
  }
}

export type MakerCount = { provider: string; name: string; count: number };

export function makersOf(models: AiCatalogModel[]): MakerCount[] {
  const map = new Map<string, MakerCount>();
  for (const m of models) {
    const entry = map.get(m.provider) ?? { provider: m.provider, name: m.providerName, count: 0 };
    entry.count++;
    map.set(m.provider, entry);
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export const activeFilterCount = (f: CatalogFilters): number =>
  [f.free, f.tools, f.vision, f.imageOut, f.reasoning, f.structured, f.selectedOnly].filter(Boolean)
    .length +
  (f.minContext ? 1 : 0) +
  (f.price !== "any" ? 1 : 0) +
  (f.makers.length ? 1 : 0);

// ---------------------------------------------------------------------------------------------
// Selections

export type SelectionSummary = {
  count: number;
  free: number;
  tools: number;
  image: number;
  /** Cheapest and dearest input price among the paid models in the selection. */
  minIn: number | null;
  maxIn: number | null;
  minOut: number | null;
  maxOut: number | null;
};

export function summariseSelection(models: AiModelRef[]): SelectionSummary {
  // A snapshot without prices (a retired model nothing is known about) has no price to range over.
  const paid = models.filter(
    (m) =>
      !m.free &&
      !(m.imageOut && !m.completionPrice) &&
      Number.isFinite(m.promptPrice) &&
      Number.isFinite(m.completionPrice),
  );
  const range = (pick: (m: AiModelRef) => number) =>
    paid.length ? [Math.min(...paid.map(pick)), Math.max(...paid.map(pick))] : [null, null];
  const [minIn, maxIn] = range((m) => m.promptPrice);
  const [minOut, maxOut] = range((m) => m.completionPrice);
  return {
    count: models.length,
    free: models.filter((m) => m.free).length,
    // Agents run on any granted model that can call tools (`agentModels`), image makers included.
    tools: models.filter((m) => m.tools).length,
    image: models.filter((m) => m.imageOut).length,
    minIn: minIn ?? null,
    maxIn: maxIn ?? null,
    minOut: minOut ?? null,
    maxOut: maxOut ?? null,
  };
}

/** "$0.15 to $15.00 in · $0.60 to $75.00 out, per million tokens". */
export function priceRangeLine(s: SelectionSummary): string {
  if (!s.count) return "";
  if (s.minIn === null || s.maxIn === null || s.minOut === null || s.maxOut === null)
    return s.free === s.count ? "All free" : "";
  const span = (a: number, b: number) =>
    a === b ? formatTokenPrice(a) : `${formatTokenPrice(a)} to ${formatTokenPrice(b)}`;
  return `${span(s.minIn, s.maxIn)} in · ${span(s.minOut, s.maxOut)} out per million tokens`;
}

// ---------------------------------------------------------------------------------------------
// What typical use costs

export type UsageScenario = {
  id: string;
  label: string;
  assumption: string;
  kind: "text" | "image";
};

/** The scenarios, with the token counts they assume. Shown beside every estimate. */
export const SCENARIOS: (UsageScenario & { input: number; output: number; count: number })[] = [
  {
    id: "chat",
    label: "One chat reply",
    assumption: "2,000 tokens in, 500 out",
    kind: "text",
    input: 2_000,
    output: 500,
    count: 1,
  },
  {
    id: "writing",
    label: "100 writing-tool edits",
    assumption: "each 1,000 in, 400 out",
    kind: "text",
    input: 1_000,
    output: 400,
    count: 100,
  },
  {
    id: "autofill",
    label: "1,000 autofilled rows",
    assumption: "each 400 in, 60 out",
    kind: "text",
    input: 400,
    output: 60,
    count: 1000,
  },
  {
    id: "agent",
    label: "A 20-step agent task",
    assumption: "20 steps, each reads about 4,000 tokens and writes 250",
    kind: "text",
    input: 4_000,
    output: 250,
    count: 20,
  },
];

/** Dollars for one generated image (an estimate the catalog already worked out), or null. */
export const imageCost = (m: AiModelRef): number | null => m.imagePrice || null;

export type Estimate = { id: string; label: string; assumption: string; dollars: number | null };

export function estimateCosts(m: AiModelRef): Estimate[] {
  if (m.imageOut && !m.tools) {
    const one = imageCost(m);
    return [
      {
        id: "image-1",
        label: "One image",
        assumption: "estimated from the model\u2019s image token price",
        dollars: m.free ? 0 : one,
      },
      { id: "image-50", label: "50 images", assumption: "", dollars: m.free ? 0 : one && one * 50 },
    ];
  }
  return SCENARIOS.map((s) => ({
    id: s.id,
    label: s.label,
    assumption: s.assumption,
    dollars: m.free
      ? 0
      : s.count * ((s.input * m.promptPrice + s.output * m.completionPrice) / 1_000_000),
  }));
}

/** "$0.12", "$0.0042", "Free", "$12". Small sums keep their significant digits. */
export function formatDollars(n: number | null): string {
  if (n === null) return "Unknown";
  if (n === 0) return "Free";
  if (n >= 100) return `$${Math.round(n).toLocaleString("en-US")}`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(3).replace(/0$/, "")}`;
  if (n >= 0.0001) return `$${n.toFixed(4).replace(/0+$/, "")}`;
  return "<$0.0001";
}

// ---------------------------------------------------------------------------------------------
// Words for the details view

const PARAMETER_WORDS: Record<string, string> = {
  tools: "Tool calling",
  tool_choice: "Choose which tool to call",
  parallel_tool_calls: "Several tool calls at once",
  structured_outputs: "Structured output (JSON schema)",
  response_format: "JSON mode",
  reasoning: "Reasoning",
  include_reasoning: "Show the reasoning",
  reasoning_effort: "Reasoning effort",
  verbosity: "Answer length control",
  web_search_options: "Built-in web search",
  temperature: "Temperature",
  top_p: "Top P sampling",
  top_k: "Top K sampling",
  min_p: "Min P sampling",
  top_a: "Top A sampling",
  max_tokens: "Maximum output length",
  max_completion_tokens: "Maximum output length",
  stop: "Stop sequences",
  seed: "Repeatable results (seed)",
  frequency_penalty: "Frequency penalty",
  presence_penalty: "Presence penalty",
  repetition_penalty: "Repetition penalty",
  logprobs: "Token probabilities",
  top_logprobs: "Top token probabilities",
  logit_bias: "Token bias",
  prediction: "Predicted output",
};

export const parameterWord = (key: string): string =>
  PARAMETER_WORDS[key] ?? key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Parameters worth a person's attention come first; the sampling knobs follow. */
const PARAMETER_ORDER = Object.keys(PARAMETER_WORDS);

export function parameterList(keys: string[]): string[] {
  const words = new Map<string, string>();
  for (const key of keys) {
    const word = parameterWord(key);
    if (
      !words.has(word) ||
      PARAMETER_ORDER.indexOf(key) < PARAMETER_ORDER.indexOf(words.get(word)!)
    )
      words.set(word, key);
  }
  return [...words.entries()]
    .sort(
      (a, b) =>
        (PARAMETER_ORDER.indexOf(a[1]) + 1 || 999) - (PARAMETER_ORDER.indexOf(b[1]) + 1 || 999),
    )
    .map(([word]) => word);
}

export const MODALITY_WORDS: Record<string, string> = {
  text: "Text",
  image: "Images",
  audio: "Audio",
  video: "Video",
  file: "Files",
  embeddings: "Embeddings",
};

export const modalityList = (list: string[]): string =>
  list.length ? list.map((x) => MODALITY_WORDS[x] ?? x).join(", ") : "Text";

/** Days from now to an expiry date, or null when there is none or it has not been set. */
export function daysUntil(date: string | null, now = Date.now()): number | null {
  if (!date) return null;
  const at = Date.parse(date);
  if (!Number.isFinite(at)) return null;
  return Math.ceil((at - now) / 86_400_000);
}

export const contextLine = (m: AiModelRef): string =>
  `${formatContext(m.contextLength)} context${m.maxOutput ? ` · ${formatContext(m.maxOutput)} max output` : ""}`;
