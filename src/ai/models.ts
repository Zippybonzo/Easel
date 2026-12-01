import type { AiCatalogModel, AiGrant, AiModelRef, WorkspaceAiSettings } from "./types";

/** Pure model-list logic, shared by the server's checks and the pickers. */

export const toModelRef = (m: AiCatalogModel): AiModelRef => ({
  id: m.id,
  name: m.name,
  provider: m.provider,
  providerName: m.providerName,
  contextLength: m.contextLength,
  maxOutput: m.maxOutput,
  promptPrice: m.promptPrice,
  completionPrice: m.completionPrice,
  imagePrice: m.imagePrice,
  free: m.free,
  tools: m.tools,
  vision: m.vision,
  reasoning: m.reasoning,
  structured: m.structured,
  imageOut: m.imageOut,
  ...(m.imageRatios ? { imageRatios: m.imageRatios } : {}),
  ...(m.imageReferences !== undefined ? { imageReferences: m.imageReferences } : {}),
  ...(m.imageZdr !== undefined ? { imageZdr: m.imageZdr } : {}),
});

/** A rough "price of a typical turn" used only to rank models from cheap to dear. */
export const blendedPrice = (m: Pick<AiModelRef, "promptPrice" | "completionPrice">): number =>
  m.promptPrice * 0.75 + m.completionPrice * 0.25;

const textModels = (models: AiModelRef[]) => models.filter((m) => !m.imageOut || m.tools);

/** Models an agent can run on: granted, tool-capable, and inside the admin's shortlist if any. */
export function agentModels(grant: AiGrant, shortlist: string[]): AiModelRef[] {
  const capable = textModels(grant.models).filter((m) => m.tools);
  if (!shortlist.length) return capable;
  const picked = capable.filter((m) => shortlist.includes(m.id));
  return picked.length ? picked : capable;
}

/**
 * The image models a workspace can use. With zero retention on, a model no provider serves with
 * Zero Data Retention can't make a picture at all, so it isn't offered; one whose support isn't
 * known yet still is.
 */
export const imageModels = (grant: AiGrant, zeroRetention = false): AiModelRef[] =>
  grant.caps.images
    ? grant.models.filter((m) => m.imageOut && !(zeroRetention && m.imageZdr === false))
    : [];

/** The model for quick, single-shot work: the admin's pick, else the cheapest granted one. */
export function fastModel(grant: AiGrant, settings: WorkspaceAiSettings): string | null {
  const candidates = textModels(grant.models).filter((m) => !m.imageOut);
  if (settings.models.fast && candidates.some((m) => m.id === settings.models.fast))
    return settings.models.fast;
  const sorted = [...candidates].sort((a, b) => blendedPrice(a) - blendedPrice(b));
  // Prefer something paid-but-cheap over a free tier when both exist: free endpoints are
  // rate limited hard, which reads as "the writing tools are flaky".
  return (sorted.find((m) => !m.free) ?? sorted[0])?.id ?? null;
}

/** Mail's model: the workspace's pick when it is still granted, else the fast model. */
export function mailModel(grant: AiGrant, settings: WorkspaceAiSettings): string | null {
  const candidates = textModels(grant.models).filter((m) => !m.imageOut);
  if (settings.models.mail && candidates.some((m) => m.id === settings.models.mail))
    return settings.models.mail;
  return fastModel(grant, settings);
}

export function defaultOf(models: AiModelRef[], preferred: string | null): string | null {
  if (preferred && models.some((m) => m.id === preferred)) return preferred;
  return models[0]?.id ?? null;
}

/** Resolves the model a request may use: the one asked for if it is offered, else the default. */
export function pickModel(
  offered: AiModelRef[],
  requested: string | null | undefined,
  fallback: string | null,
): string | null {
  if (requested && offered.some((m) => m.id === requested)) return requested;
  return defaultOf(offered, fallback);
}

const usd = (n: number, digits: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** "$3.00", "$0.15", "$0.0375", "Free". Per million tokens. */
export function formatTokenPrice(perMillion: number): string {
  if (perMillion <= 0) return "Free";
  if (perMillion >= 1) return `$${usd(perMillion, 2)}`;
  if (perMillion >= 0.01)
    return `$${usd(perMillion, perMillion * 100 === Math.round(perMillion * 100) ? 2 : 3)}`;
  // Below a hundredth of a cent, four places would print a real price as "$0.0000".
  if (perMillion < 0.0001) return "<$0.0001";
  return `$${usd(perMillion, 4)}`;
}

/** "200K", "1M", "32K". */
export function formatContext(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1).replace(/\.0$/, "")}M`;
  }
  // 999,500 tokens would round to "1000K": say "1M" instead.
  if (tokens >= 999_500) return "1M";
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return String(tokens);
}

/** Money for dashboards: "$0.00" stays readable, small sums keep their cents. */
export function formatMicros(micros: number): string {
  const dollars = micros / 1_000_000;
  if (dollars === 0) return "$0.00";
  if (dollars < 0.01) return "<$0.01";
  return `$${usd(dollars, 2)}`;
}

export function formatCredits(micros: number): string {
  const credits = micros / 1000;
  if (credits === 0) return "0";
  if (credits < 1) return "<1";
  return Math.round(credits).toLocaleString("en-US");
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 999_950_000) return "1.0B";
  if (n >= 999_500) return "1.0M";
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}
