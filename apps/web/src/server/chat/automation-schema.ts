import { AUTOMATION_LIMITS } from "@/lib/chat/automations";
import { z } from "zod";

/** What the automation routes accept; the limits proper are checked in `automationProblem`. */
export const automationBody = z.object({
  name: z.string().max(AUTOMATION_LIMITS.name * 2),
  keywords: z
    .array(z.string().max(AUTOMATION_LIMITS.keyword * 2))
    .max(AUTOMATION_LIMITS.keywords * 2),
  match: z.enum(["word", "contains", "exact"]),
  reply: z.enum(["text", "ai"]),
  visibility: z.enum(["public", "private"]),
  text: z.string().max(AUTOMATION_LIMITS.text * 2),
  prompt: z.string().max(AUTOMATION_LIMITS.prompt * 2),
  cooldownSeconds: z.number().int(),
  enabled: z.boolean().optional(),
  includeDms: z.boolean().optional(),
});
