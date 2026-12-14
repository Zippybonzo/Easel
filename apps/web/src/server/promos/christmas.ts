import { CHRISTMAS_EXPERIMENT, CHRISTMAS_GOAL, christmasActive } from "@/lib/themes";
import { first } from "../db/client";
import { ensureExperiment, experimentVariant, flagContext, trackExperimentEvent } from "../flags";
import { notifyPlatform } from "../notifications/platform";

/**
 * The Christmas theme promotion. Everyone can pick the theme in Settings until 6 January; the
 * experiment decides who is also told about it with an Inbox notification. The first variant
 * (control) hears nothing, `promo` gets one notice, and picking the theme is the conversion.
 */
export async function announceChristmasTheme(
  userId: string,
  workspaceId: string,
): Promise<{ announced: boolean; variant: string }> {
  if (!christmasActive()) return { announced: false, variant: "control" };
  await ensureExperiment(CHRISTMAS_EXPERIMENT, {
    name: "Christmas theme notification",
    description:
      "Does a notification about the limited-time Christmas theme (until 6 January) get more people to try it? The theme itself is open to everyone.",
    goal: CHRISTMAS_GOAL,
    variants: [
      { key: "control", weight: 50 },
      { key: "promo", weight: 50 },
    ],
    unit: "user",
  });
  const ctx = await flagContext({ userId, workspaceId });
  const variant = await experimentVariant(CHRISTMAS_EXPERIMENT, ctx);
  if (variant !== "promo") return { announced: false, variant };
  // One notice per person for good: reading or ignoring it does not bring it back.
  const seen = await first<{ id: string }>(
    "SELECT id FROM platform_notifications WHERE user_id = ? AND kind = 'theme_promo' LIMIT 1",
    [userId],
  );
  if (seen) return { announced: false, variant };
  const ids = await notifyPlatform([userId], {
    kind: "theme_promo",
    payload: {
      theme: "christmas",
      title: "Try the Christmas theme",
      body: "A snowy, evergreen look for the season. It runs until 6 January.",
    },
  });
  return { announced: ids.length > 0, variant };
}

/** Someone switched to the Christmas theme: the experiment's conversion. */
export async function trackChristmasThemeApplied(
  userId: string,
  workspaceId: string,
): Promise<void> {
  if (!christmasActive()) return;
  await trackExperimentEvent(CHRISTMAS_GOAL, await flagContext({ userId, workspaceId }));
}
