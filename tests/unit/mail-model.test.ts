import { mailModel } from "@/ai/models";
import { type AiGrant, type AiModelRef, DEFAULT_AI_CAPS, DEFAULT_AI_SETTINGS } from "@/ai/types";
import { describe, expect, it } from "vitest";

const ref = (id: string, price: number): AiModelRef => ({
  id,
  name: id,
  provider: id.split("/")[0]!,
  providerName: id.split("/")[0]!,
  contextLength: 200_000,
  maxOutput: null,
  promptPrice: price,
  completionPrice: price * 4,
  imagePrice: null,
  free: false,
  tools: true,
  vision: false,
  reasoning: false,
  structured: true,
  imageOut: false,
});

const grant: AiGrant = {
  enabled: true,
  models: [ref("acme/big", 5), ref("acme/small", 0.5)],
  monthlyBudgetMicros: null,
  caps: DEFAULT_AI_CAPS,
};
const settings = (mail: string | null, fast: string | null = null) => ({
  ...DEFAULT_AI_SETTINGS,
  models: { ...DEFAULT_AI_SETTINGS.models, mail, fast },
});

describe("Mail model", () => {
  it("uses the workspace's pick while it is granted", () => {
    expect(mailModel(grant, settings("acme/big"))).toBe("acme/big");
  });
  it("falls back to the fast model when unset or no longer granted", () => {
    expect(mailModel(grant, settings(null))).toBe("acme/small");
    expect(mailModel(grant, settings("acme/gone", "acme/big"))).toBe("acme/big");
  });
});
