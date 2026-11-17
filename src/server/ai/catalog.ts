import type { AiCatalog, AiCatalogModel } from "@/ai/types";
import { nowIso } from "@/lib/time";
import { edgeGetJson, edgePutJson } from "../cache/edge";
import { localCached, localDelete } from "../cache/local";
import { fetchImageModelList, fetchModelList, fetchZdrModelIds } from "./openrouter";

/**
 * The OpenRouter model catalog, slimmed to what Easel shows.
 *
 * The raw list is close to a megabyte, so it is fetched at most every six hours per colo
 * (Cache API, free) and held parsed in the isolate for ten minutes. Only the admin console and
 * the daily price refresh read it: everyday requests use the model snapshots saved with each
 * workspace's grant and never touch the catalog.
 */

// v2: the list includes image-only models. v3: image models carry what the image endpoint
// takes for each. A new key each time, so a deploy doesn't serve the old list from the edge
// for up to six hours.
const EDGE_KEY = "ai:catalog:v3";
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

/** What the image endpoint takes for one model, from the image router's own list. */
export type ImageRouterEntry = { ratios: string[]; references: boolean; svgOnly: boolean };

export function imageRouterInfo(raw: unknown[]): Map<string, ImageRouterEntry> {
  const out = new Map<string, ImageRouterEntry>();
  for (const entry of raw) {
    const m = entry as Record<string, any>;
    if (!m || typeof m.id !== "string") continue;
    const params = (m.supported_parameters ?? {}) as Record<string, any>;
    const formats = strings(params.output_format?.values);
    out.set(m.id, {
      // "auto" lets the provider choose, which is no shape anyone picked.
      ratios: strings(params.aspect_ratio?.values).filter((r) =>
        /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(r),
      ),
      references: !!params.input_references,
      svgOnly: formats.length > 0 && formats.every((f) => f === "svg"),
    });
  }
  return out;
}

/**
 * Fits an image model to what the image endpoint does with it. Only a model the router
 * serves can make pictures here, and one that only draws SVG can't be stored as an image, so
 * either loses its image side (and an image-only model goes). With no router list to go by
 * (it couldn't be read), models are left as the main list describes them.
 */
function withImageInfo(
  model: AiCatalogModel,
  router: Map<string, ImageRouterEntry>,
  zdr: Set<string> | null,
): AiCatalogModel | null {
  if (!model.imageOut) return model;
  const zdrInfo = zdr ? { imageZdr: zdr.has(model.id) } : {};
  if (!router.size) return { ...model, ...zdrInfo };
  const info = router.get(model.id);
  if (!info || info.svgOnly) {
    const textToo = model.outputModalities.includes("text");
    return textToo ? { ...model, imageOut: false } : null;
  }
  return { ...model, imageRatios: info.ratios, imageReferences: info.references, ...zdrInfo };
}

export function slimCatalog(
  raw: unknown[],
  imageRouter: Map<string, ImageRouterEntry> = new Map(),
  /** Models with a Zero Data Retention endpoint; null when that isn't known. */
  zdr: Set<string> | null = null,
): AiCatalogModel[] {
  const out: AiCatalogModel[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const slim = slimModel(entry);
    const model = slim ? withImageInfo(slim, imageRouter, zdr) : null;
    // Routers ("openrouter/auto") pick a model per request, so their price cannot be capped,
    // and ":batch" endpoints answer hours later, which nothing interactive can wait for.
    if (!model || model.provider === "openrouter" || model.id.endsWith(":batch")) continue;
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

/**
 * The lists, read side by side: the models, what the image endpoint takes for each, and which
 * models can be served with Zero Data Retention.
 */
async function fetchCatalog(): Promise<AiCatalog> {
  const [models, images, zdr] = await Promise.all([
    fetchModelList(),
    fetchImageModelList(),
    fetchZdrModelIds(),
  ]);
  return { fetchedAt: nowIso(), models: slimCatalog(models, imageRouterInfo(images), zdr) };
}

async function load(): Promise<AiCatalog> {
  const cached = await edgeGetJson<AiCatalog>(EDGE_KEY);
  if (cached?.models?.length) return cached;
  const catalog = await fetchCatalog();
  if (catalog.models.length) await edgePutJson(EDGE_KEY, catalog, EDGE_TTL_S);
  return catalog;
}

export function getCatalog(): Promise<AiCatalog> {
  return localCached(LOCAL_KEY, LOCAL_TTL_MS, load);
}

/** Fetches a fresh list now ("Refresh" in the admin console). */
export async function refreshCatalog(): Promise<AiCatalog> {
  const catalog = await fetchCatalog();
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
