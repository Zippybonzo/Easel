import { z } from "zod";

export const flagBody = z.object({
  description: z.string().trim().max(300).optional(),
  enabled: z.boolean().optional(),
  rolloutPercent: z.number().int().min(0).max(100).optional(),
  planIds: z.array(z.string().min(1).max(64)).max(50).optional(),
  workspaceIds: z.array(z.string().min(1).max(64)).max(200).optional(),
});

export const variantsSchema = z
  .array(z.object({ key: z.string().min(1).max(32), weight: z.number().min(0).max(1000) }))
  .min(2)
  .max(6);

export const experimentBody = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  variants: variantsSchema,
  unit: z.enum(["user", "workspace"]).optional(),
  planIds: z.array(z.string().min(1).max(64)).max(50).optional(),
  trafficPercent: z.number().int().min(1).max(100).optional(),
  goal: z.string().trim().max(64).optional(),
});
