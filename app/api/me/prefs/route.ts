import { ONBOARDING_STEPS, normalizeOnboarding } from "@/lib/onboarding";
import { normalizeSidebarPrefs } from "@/lib/sidebar-prefs";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { readUserPrefs, writeUserPrefs } from "@/server/db/queries/user-prefs";
import { saveOnboardingPatch } from "@/server/onboarding/prefs";
import { z } from "zod";

const timestamp = z.string().max(40);

/** The browser may tick steps off, hide or show the checklist and finish it; nothing else. */
const onboardingPatch = z.object({
  steps: z.record(z.enum(ONBOARDING_STEPS), timestamp).optional(),
  dismissedAt: timestamp.nullable().optional(),
  completedAt: timestamp.nullable().optional(),
  updatedAt: z.number().finite().nonnegative().optional(),
});

const shape = (prefs: Record<string, unknown>) => ({
  sidebar: normalizeSidebarPrefs(prefs.sidebar),
  onboarding: normalizeOnboarding(prefs.onboarding),
});

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  return json(shape(await readUserPrefs(user.id)));
});

export const PATCH = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({ sidebar: z.unknown().optional(), onboarding: onboardingPatch.optional() }),
  );
  if (body.sidebar !== undefined)
    await writeUserPrefs(user.id, { sidebar: normalizeSidebarPrefs(body.sidebar) });
  if (body.onboarding) await saveOnboardingPatch(user.id, body.onboarding);
  return json(shape(await readUserPrefs(user.id)));
});
