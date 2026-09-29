import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BANNED_DEPENDENCIES,
  BANNED_DEPENDENCY_PREFIXES,
  declaresAiBinding,
  findBannedDependencies,
  findWranglerConfigs,
  parseJsonc,
} from "../../scripts/audit-no-ai";

describe("no AI features", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };

  it("does not depend on any AI package", () => {
    for (const banned of ["@blocknote/xl-ai", "openai", "@anthropic-ai/sdk", "langchain"])
      expect(deps[banned]).toBeUndefined();
    expect(findBannedDependencies(pkg)).toEqual([]);
  });

  it("exposes an audit script", () => {
    expect(pkg.scripts["audit:no-ai"]).toBeDefined();
  });

  it("bans every known AI SDK by name", () => {
    for (const name of [
      "ai",
      "@cloudflare/ai",
      "workers-ai-provider",
      "cohere-ai",
      "@huggingface/inference",
      "ollama",
      "@google/genai",
      "groq-sdk",
    ])
      expect(BANNED_DEPENDENCIES).toContain(name);
  });

  it("bans AI SDK scopes by prefix", () => {
    expect(BANNED_DEPENDENCY_PREFIXES).toEqual(["@ai-sdk/", "@anthropic-ai/", "@mistralai/"]);
    const found = findBannedDependencies({
      dependencies: { "@ai-sdk/openai": "^1.0.0", "@mistralai/mistralai": "^1.0.0", react: "^19" },
      devDependencies: { "@anthropic-ai/claude-code": "^1.0.0", "@ai-sdk-not": "^1.0.0" },
      peerDependencies: { ai: "^4.0.0" },
    });
    expect(found).toEqual([
      "@ai-sdk/openai",
      "@anthropic-ai/claude-code",
      "@mistralai/mistralai",
      "ai",
    ]);
  });

  it("does not flag look-alike package names", () => {
    expect(
      findBannedDependencies({
        dependencies: {
          aim: "1.0.0",
          "ai-utils": "1.0.0",
          "@ai/tools": "1.0.0",
          airtable: "1.0.0",
        },
      }),
    ).toEqual([]);
  });
});

describe("wrangler ai binding", () => {
  it("parses JSONC with comments and trailing commas", () => {
    const parsed = parseJsonc(`{
      // line comment
      "url": "https://example.com/a//b", /* block */
      "list": [1, 2, 3,],
      "text": "a, } and /* not a comment */",
      "nested": { "k": "v", },
    }`);
    expect(parsed).toEqual({
      url: "https://example.com/a//b",
      list: [1, 2, 3],
      text: "a, } and /* not a comment */",
      nested: { k: "v" },
    });
  });

  it("detects an ai binding at the top level and in environments", () => {
    expect(declaresAiBinding({ ai: { binding: "AI" } })).toBe(true);
    expect(declaresAiBinding({ env: { staging: { ai: { binding: "AI" } } } })).toBe(true);
    expect(declaresAiBinding({ d1_databases: [{ binding: "DB" }], env: { staging: {} } })).toBe(
      false,
    );
    expect(declaresAiBinding(null)).toBe(false);
  });

  it("finds both committed wrangler configs", () => {
    const configs = findWranglerConfigs();
    expect(configs).toContain("wrangler.jsonc");
    expect(configs).toContain("wrangler.local-verify.jsonc");
  });

  it("declares no ai binding in any wrangler config", () => {
    for (const file of findWranglerConfigs())
      expect(declaresAiBinding(parseJsonc(readFileSync(file, "utf8"))), file).toBe(false);
  });
});
