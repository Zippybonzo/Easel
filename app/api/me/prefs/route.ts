import { ONBOARDING_STEPS, normalizeOnboarding } from "@/lib/onboarding";
import { DATE_ORDERS, normalizeFormatPrefs, validTimeZone } from "@/lib/personal-format";
import { normalizeSidebarPrefs } from "@/lib/sidebar-prefs";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { readUserPrefs, writeUserPrefs } from "@/server/db/queries/user-prefs";
import { savePrefs } from "@/server/notifications/prefs";
import { saveOnboardingPatch } from "@/server/onboarding/prefs";
import { viewerFormat } from "@/server/user-format";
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
  format: normalizeFormatPrefs(prefs.format),
});

/** Date and time settings; a field left out (or null) is Automatic. */
const formatPatch = z.object({
  timeZone: z.string().max(64).refine(validTimeZone, "Unknown time zone").nullable().optional(),
  weekStart: z
    .union([z.literal(0), z.literal(1)])
    .nullable()
    .optional(),
  clock: z.enum(["12", "24"]).nullable().optional(),
  dateOrder: z.enum(DATE_ORDERS).nullable().optional(),
});

export const GET = route(async () => {
  const { user } = await requireAuthContext();
  return json(shape(await readUserPrefs(user.id)));
});

export const PATCH = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({
      sidebar: z.unknown().optional(),
      onboarding: onboardingPatch.optional(),
      format: formatPatch.optional(),
    }),
  );
  if (body.sidebar !== undefined)
    await writeUserPrefs(user.id, { sidebar: normalizeSidebarPrefs(body.sidebar) });
  if (body.onboarding) await saveOnboardingPatch(user.id, body.onboarding);
  if (body.format) {
    const format = normalizeFormatPrefs(body.format);
    await writeUserPrefs(user.id, { format });
    // The digest is sent at an hour in this zone, so it follows the setting too (Automatic:
    // the zone this browser reported).
    const zone = format.timeZone ?? (await viewerFormat(user.id)).format.timeZone;
    if (zone !== "UTC" || format.timeZone) await savePrefs(user.id, { timezone: zone });
  }
  return json(shape(await readUserPrefs(user.id)));
});
