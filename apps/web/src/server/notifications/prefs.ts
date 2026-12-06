import { z } from "zod";
import { getPrefs, setPrefs } from "../db/queries/notifications";

/** What "until I turn it off" is stored as. */
export const DND_FOREVER = "9999-12-31T00:00:00.000Z";

export function validTimezone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export const prefsInput = z.object({
  inApp: z.record(z.boolean()).optional(),
  discordDm: z.record(z.boolean()).optional(),
  discordDmEnabled: z.boolean().optional(),
  discordUserId: z.string().optional(),
  digest: z.enum(["off", "daily", "weekly"]).optional(),
  digestHour: z.number().int().min(0).max(23).optional(),
  timezone: z.string().max(64).refine(validTimezone, "Unknown time zone").optional(),
  /** Do not disturb until then; null turns it off. "Until I turn it off" is a far-off date. */
  dndUntil: z
    .string()
    .datetime()
    .refine((v) => Date.parse(v) <= Date.parse(DND_FOREVER), "That’s too far ahead")
    .nullable()
    .optional(),
});

export type PrefsInput = z.infer<typeof prefsInput>;

export async function savePrefs(userId: string, input: PrefsInput): Promise<void> {
  const current = await getPrefs(userId);
  await setPrefs(userId, {
    ...current,
    ...input,
    inApp: { ...current.inApp, ...input.inApp },
    discordDm: { ...current.discordDm, ...input.discordDm },
  });
}
