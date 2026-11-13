/**
 * New-user onboarding state, stored per user in `users.prefs_json.onboarding`.
 *
 * `startedAt` and `starter` belong to the server: they are written when a member's
 * "Getting started" page is created (src/server/onboarding/starter.ts). `steps`,
 * `dismissedAt` and `completedAt` belong to the client, which saves them through
 * `PATCH /api/me/prefs`; `updatedAt` orders the client's copies the way the sidebar
 * preferences do, so the newer of the server copy and this browser's cache wins.
 */

export const ONBOARDING_STEPS = ["search", "slash", "page", "icon", "share"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export type StarterRecord = { pageId: string | null; createdAt: string };

export type OnboardingPrefs = {
  startedAt?: string;
  dismissedAt?: string;
  completedAt?: string;
  steps: Partial<Record<OnboardingStep, string>>;
  starter: Record<string, StarterRecord>;
  updatedAt: number;
};

/** The only fields a client may write. */
export type OnboardingClientPatch = {
  steps?: Partial<Record<OnboardingStep, string>>;
  dismissedAt?: string | null;
  completedAt?: string | null;
  updatedAt?: number;
};

const MAX_STARTERS = 200;
const KEY = /^[\w-]{1,64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export const isOnboardingStep = (value: unknown): value is OnboardingStep =>
  typeof value === "string" && (ONBOARDING_STEPS as readonly string[]).includes(value);

/** A stored timestamp: an ISO-like string that parses as a date. */
export function cleanTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 40) return undefined;
  return Number.isNaN(Date.parse(value)) ? undefined : value;
}

/** Workspace ids and page ids end up in JSON paths, so only plain word characters pass. */
export const isPrefsKey = (value: unknown): value is string =>
  typeof value === "string" && KEY.test(value);

function cleanSteps(value: unknown): Partial<Record<OnboardingStep, string>> {
  const steps: Partial<Record<OnboardingStep, string>> = {};
  if (!isRecord(value)) return steps;
  for (const step of ONBOARDING_STEPS) {
    const at = cleanTimestamp(value[step]);
    if (at) steps[step] = at;
  }
  return steps;
}

function cleanStarter(value: unknown): Record<string, StarterRecord> {
  const starter: Record<string, StarterRecord> = {};
  if (!isRecord(value)) return starter;
  let count = 0;
  for (const [workspaceId, raw] of Object.entries(value)) {
    if (count >= MAX_STARTERS) break;
    if (!isPrefsKey(workspaceId) || !isRecord(raw)) continue;
    const createdAt = cleanTimestamp(raw.createdAt);
    if (!createdAt) continue;
    starter[workspaceId] = { pageId: isPrefsKey(raw.pageId) ? raw.pageId : null, createdAt };
    count++;
  }
  return starter;
}

export const defaultOnboarding = (): OnboardingPrefs => ({ steps: {}, starter: {}, updatedAt: 0 });

export function normalizeOnboarding(value: unknown): OnboardingPrefs {
  if (!isRecord(value)) return defaultOnboarding();
  const prefs: OnboardingPrefs = {
    steps: cleanSteps(value.steps),
    starter: cleanStarter(value.starter),
    updatedAt:
      typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) && value.updatedAt > 0
        ? value.updatedAt
        : 0,
  };
  const startedAt = cleanTimestamp(value.startedAt);
  const dismissedAt = cleanTimestamp(value.dismissedAt);
  const completedAt = cleanTimestamp(value.completedAt);
  if (startedAt) prefs.startedAt = startedAt;
  if (dismissedAt) prefs.dismissedAt = dismissedAt;
  if (completedAt) prefs.completedAt = completedAt;
  return prefs;
}

/** The copy sent to the browser for one workspace: other workspaces' starter pages stay out. */
export function onboardingForWorkspace(value: unknown, workspaceId: string): OnboardingPrefs {
  const prefs = normalizeOnboarding(value);
  const mine = prefs.starter[workspaceId];
  return { ...prefs, starter: mine ? { [workspaceId]: mine } : {} };
}

export const doneCount = (prefs: OnboardingPrefs): number =>
  ONBOARDING_STEPS.filter((step) => prefs.steps[step]).length;

export const allStepsDone = (prefs: OnboardingPrefs): boolean =>
  doneCount(prefs) === ONBOARDING_STEPS.length;

export const nextStep = (prefs: OnboardingPrefs): OnboardingStep | null =>
  ONBOARDING_STEPS.find((step) => !prefs.steps[step]) ?? null;

/** Started and not finished: steps are still being noticed, even while the card is hidden. */
export const isOnboardingActive = (prefs: OnboardingPrefs | null | undefined): boolean =>
  !!prefs?.startedAt && !prefs.completedAt && !allStepsDone(prefs);

/** The sidebar card shows while onboarding is active and the person has not hidden it. */
export const isChecklistVisible = (prefs: OnboardingPrefs | null | undefined): boolean =>
  isOnboardingActive(prefs) && !prefs?.dismissedAt;

export const starterPageId = (
  prefs: OnboardingPrefs | null | undefined,
  workspaceId: string,
): string | null => prefs?.starter[workspaceId]?.pageId ?? null;

/** Marks a step done; returns the same object when there is nothing to change. */
export function markStep(
  prefs: OnboardingPrefs,
  step: OnboardingStep,
  at: string,
  now: number,
): OnboardingPrefs {
  if (prefs.steps[step] || !isOnboardingActive(prefs)) return prefs;
  const next: OnboardingPrefs = { ...prefs, steps: { ...prefs.steps, [step]: at }, updatedAt: now };
  if (allStepsDone(next)) next.completedAt = at;
  return next;
}

/** Steps only ever get done; the earlier time wins when both copies have one. */
export function unionSteps(
  a: Partial<Record<OnboardingStep, string>>,
  b: Partial<Record<OnboardingStep, string>>,
): Partial<Record<OnboardingStep, string>> {
  const out: Partial<Record<OnboardingStep, string>> = {};
  for (const step of ONBOARDING_STEPS) {
    const x = a[step];
    const y = b[step];
    const at = x && y ? (Date.parse(x) <= Date.parse(y) ? x : y) : (x ?? y);
    if (at) out[step] = at;
  }
  return out;
}

/**
 * Combines the server copy with this browser's cached copy. `startedAt` and `starter` come
 * from the server; steps are the union; hiding and finishing follow whichever copy changed
 * last, except that a finished onboarding never comes back.
 */
export function mergeOnboarding(server: OnboardingPrefs, local: OnboardingPrefs): OnboardingPrefs {
  const newer = local.updatedAt > server.updatedAt ? local : server;
  const merged: OnboardingPrefs = {
    steps: unionSteps(server.steps, local.steps),
    starter: server.starter,
    updatedAt: Math.max(server.updatedAt, local.updatedAt),
  };
  if (server.startedAt) merged.startedAt = server.startedAt;
  if (newer.dismissedAt) merged.dismissedAt = newer.dismissedAt;
  const completedAt = server.completedAt ?? local.completedAt;
  if (completedAt) merged.completedAt = completedAt;
  return merged;
}

/** Whether two copies differ in anything the client saves. */
export const sameClientFields = (a: OnboardingPrefs, b: OnboardingPrefs): boolean =>
  a.dismissedAt === b.dismissedAt &&
  a.completedAt === b.completedAt &&
  ONBOARDING_STEPS.every((step) => a.steps[step] === b.steps[step]);

/** The server side of `PATCH /api/me/prefs`: what a client may change, and nothing else. */
export function applyClientPatch(
  stored: OnboardingPrefs,
  patch: OnboardingClientPatch,
): OnboardingPrefs {
  const next: OnboardingPrefs = {
    ...stored,
    steps: unionSteps(stored.steps, cleanSteps(patch.steps)),
  };
  const stamp =
    typeof patch.updatedAt === "number" && Number.isFinite(patch.updatedAt) ? patch.updatedAt : 0;
  const fresh = stamp >= stored.updatedAt;
  if (fresh && patch.dismissedAt !== undefined) {
    const dismissedAt = cleanTimestamp(patch.dismissedAt);
    if (dismissedAt) next.dismissedAt = dismissedAt;
    else next.dismissedAt = undefined;
  }
  const completedAt = stored.completedAt ?? cleanTimestamp(patch.completedAt);
  if (completedAt) next.completedAt = completedAt;
  next.updatedAt = Math.max(stored.updatedAt, stamp);
  return next;
}

/**
 * Who gets a "Getting started" page in a workspace, part one: decided from what the request
 * already knows, before any query. Guests cannot own private pages, and nothing is created
 * while an admin inspects someone's account.
 */
export function starterCheckNeeded(input: {
  flag: StarterRecord | undefined;
  role: string;
  inspecting: boolean;
}): boolean {
  return !input.flag && input.role !== "guest" && !input.inspecting;
}

/**
 * Part two: only someone who has never used the workspace. Anyone who has opened or created a
 * page there is an existing member, so nobody gets a surprise page when this ships.
 */
export const starterEligible = (input: { hasVisits: boolean; hasCreatedPages: boolean }): boolean =>
  !input.hasVisits && !input.hasCreatedPages;
