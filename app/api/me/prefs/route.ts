import { ONBOARDING_STEPS, normalizeOnboarding } from "@/lib/onboarding";
import { DATE_ORDERS, normalizeFormatPrefs, validTimeZone } from "@/lib/personal-format";
import { normalizeSidebarPrefs } from "@/lib/sidebar-prefs";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { sidebarPrefsFor, writeSidebarPrefs } from "@/server/db/queries/sidebar-prefs";
import { readUserPrefs, writeUserPrefs } from "@/server/db/queries/user-prefs";
import { savePrefs } from "@/server/notifications/prefs";
import { saveOnboardingPatch } from "@/server/onboarding/prefs";
import { requireWorkspaceContext } from "@/server/tenancy/context";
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

/** `workspaceId` picks whose layout `sidebar` is: layouts and tabs belong to one workspace each. */
const shape = (prefs: Record<string, unknown>, workspaceId: string | null) => ({
  sidebar: workspaceId ? sidebarPrefsFor(prefs, workspaceId) : normalizeSidebarPrefs(prefs.sidebar),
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
  const workspace = await requireWorkspaceContext().catch(() => null);
  return json(shape(await readUserPrefs(user.id), workspace?.workspace.id ?? null));
});

export const PATCH = route(async (request) => {
  const { user } = await requireAuthContext();
  const body = await parseBody(
    request,
    z.object({
      sidebar: z.unknown().optional(),
      /** Which workspace `sidebar` belongs to; the request's own workspace when left out. */
      workspaceId: z.string().min(1).max(64).optional(),
      onboarding: onboardingPatch.optional(),
      format: formatPatch.optional(),
    }),
  );
  // Resolved through the usual membership check, so nobody saves a layout for a workspace
  // they're not in.
  // Without a sidebar to save, the reply still carries this workspace's layout when there is one.
  const workspace =
    body.sidebar !== undefined
      ? (await requireWorkspaceContext({ workspaceId: body.workspaceId })).workspace.id
      : ((await requireWorkspaceContext({ workspaceId: body.workspaceId }).catch(() => null))
          ?.workspace.id ?? null);
  if (body.sidebar !== undefined && workspace)
    await writeSidebarPrefs(user.id, workspace, normalizeSidebarPrefs(body.sidebar));
  if (body.onboarding) await saveOnboardingPatch(user.id, body.onboarding);
  if (body.format) {
    const format = normalizeFormatPrefs(body.format);
    await writeUserPrefs(user.id, { format });
    // The digest is sent at an hour in this zone, so it follows the setting too (Automatic:
    // the zone this browser reported).
    const zone = format.timeZone ?? (await viewerFormat(user.id)).format.timeZone;
    if (zone !== "UTC" || format.timeZone) await savePrefs(user.id, { timezone: zone });
  }
  return json(shape(await readUserPrefs(user.id), workspace));
});
