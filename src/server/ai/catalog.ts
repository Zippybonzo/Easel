import type { AiCatalog, AiCatalogModel } from "@/ai/types";
import { nowIso } from "@/lib/time";
import { edgeGetJson, edgePutJson } from "../cache/edge";
import { localCached, localDelete } from "../cache/local";
import { fetchModelList } from "./openrouter";

/**
 * The OpenRouter model catalog, slimmed to what Easel shows.
 *
 * The raw list is close to a megabyte, so it is fetched at most every six hours per colo
 * (Cache API, free) and held parsed in the isolate for ten minutes. Only the admin console and
 * the daily price refresh read it: everyday requests use the model snapshots saved with each
 * workspace's grant and never touch the catalog.
 */

// v2: the list includes image-only models. A new key, so a deploy doesn't serve the old,
// text-only list from the edge for up to six hours.
const EDGE_KEY = "ai:catalog:v2";
const EDGE_TTL_S = 6 * 3600;
const LOCAL_KEY = "ai:catalog";
const LOCAL_TTL_MS = 10 * 60_000;

/** Output tokens a provider counts for one standard image. */
export const IMAGE_TOKENS = 1290;

const perMillion = (raw: unknown): number => {
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : 0;
  if (!Number.isFinite(n) || n <= 0) return 0;
  // Float noise from the per-token strings ("0.000003" × 1e6) is trimmed to 6 significant places.
  return Number((n * 1_000_000).toPrecision(6));
};

/** A price the list actually states: a number, or a numeric string, that is not negative. */
const knownPrice = (raw: unknown): boolean =>
  (typeof raw === "string" || typeof raw === "number") &&
  raw !== "" &&
  Number.isFinite(Number(raw)) &&
  Number(raw) >= 0;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

const titleCase = (slug: string): string =>
  slug
    .split(/[-_]/)
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(" ");

/** One raw catalog entry to Easel's shape, or null for entries Easel cannot use. */
export function slimModel(raw: unknown): AiCatalogModel | null {
  const m = raw as Record<string, any>;
  if (!m || typeof m.id !== "string" || !m.id.includes("/")) return null;
  const input = strings(m.architecture?.input_modalities);
  const output = strings(m.architecture?.output_modalities);
  const params = strings(m.supported_parameters);
  const imageOut = output.includes("image");
  if (!output.includes("text") && !imageOut) return null;
  const provider = m.id.split("/")[0] as string;
  const fullName = typeof m.name === "string" && m.name ? m.name : m.id;
  const colon = fullName.indexOf(": ");
  const promptPrice = perMillion(m.pricing?.prompt);
  const completionPrice = perMillion(m.pricing?.completion);
  // Image models bill generated images as output tokens. A standard 1024px image is about
  // 1,290 of them, which turns the per-token price into the per-image figure people budget in.
  const imageTokenPrice =
    imageOut && m.pricing?.image_output !== undefined ? perMillion(m.pricing.image_output) : null;
  const imagePrice =
    imageTokenPrice !== null
      ? Number(((imageTokenPrice * IMAGE_TOKENS) / 1_000_000).toPrecision(3))
      : null;
  return {
    id: m.id,
    name: (colon > 0 ? fullName.slice(colon + 2) : fullName).replace(/\s*\(free\)\s*$/i, ""),
    provider,
    providerName: colon > 0 ? fullName.slice(0, colon) : titleCase(provider),
    description: typeof m.description === "string" ? m.description.slice(0, 600) : "",
    created: typeof m.created === "number" ? m.created : 0,
    contextLength: Number(m.context_length) || Number(m.top_provider?.context_length) || 0,
    maxOutput: Number(m.top_provider?.max_completion_tokens) || null,
    promptPrice,
    completionPrice,
    imagePrice,
    imageTokenPrice,
    cacheReadPrice: m.pricing?.input_cache_read ? perMillion(m.pricing.input_cache_read) : null,
    webSearchPrice: m.pricing?.web_search ? Number(m.pricing.web_search) || null : null,
    // Free means the list says so: a ":free" id, or prices that are stated and zero. A model
    // whose entry has no pricing, or a negative one (OpenRouter's "-1" for variable pricing), is
    // of unknown cost and is never offered as free.
    free:
      m.id.endsWith(":free") ||
      (knownPrice(m.pricing?.prompt) &&
        knownPrice(m.pricing?.completion) &&
        promptPrice === 0 &&
        completionPrice === 0 &&
        !imagePrice),
    tools: params.includes("tools"),
    vision: input.includes("image"),
    reasoning: params.includes("reasoning") || params.includes("include_reasoning"),
    structured: params.includes("structured_outputs") || params.includes("response_format"),
    imageOut,
    inputModalities: input,
    outputModalities: output,
    moderated: !!m.top_provider?.is_moderated,
    expiresAt: typeof m.expiration_date === "string" ? m.expiration_date : null,
    knowledgeCutoff: typeof m.knowledge_cutoff === "string" ? m.knowledge_cutoff : null,
    supportedParameters: params,
  };
}

export function slimCatalog(raw: unknown[]): AiCatalogModel[] {
  const out: AiCatalogModel[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const model = slimModel(entry);
    // Routers ("openrouter/auto") pick a model per request, so their price cannot be capped,
    // and ":batch" endpoints answer hours later, which nothing interactive can wait for.
    if (!model || model.provider === "openrouter" || model.id.endsWith(":batch")) continue;
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

async function load(): Promise<AiCatalog> {
  const cached = await edgeGetJson<AiCatalog>(EDGE_KEY);
  if (cached?.models?.length) return cached;
  const catalog: AiCatalog = { fetchedAt: nowIso(), models: slimCatalog(await fetchModelList()) };
  if (catalog.models.length) await edgePutJson(EDGE_KEY, catalog, EDGE_TTL_S);
  return catalog;
}

export function getCatalog(): Promise<AiCatalog> {
  return localCached(LOCAL_KEY, LOCAL_TTL_MS, load);
}

/** Fetches a fresh list now ("Refresh" in the admin console). */
export async function refreshCatalog(): Promise<AiCatalog> {
  const catalog: AiCatalog = { fetchedAt: nowIso(), models: slimCatalog(await fetchModelList()) };
  if (catalog.models.length) await edgePutJson(EDGE_KEY, catalog, EDGE_TTL_S);
  localDelete(LOCAL_KEY);
  return catalog;
}

export async function catalogModels(ids: string[]): Promise<AiCatalogModel[]> {
  if (!ids.length) return [];
  const { models } = await getCatalog();
  const byId = new Map(models.map((m) => [m.id, m]));
  return ids.map((id) => byId.get(id)).filter((m): m is AiCatalogModel => !!m);
}
