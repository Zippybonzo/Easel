import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BANNED_DEPENDENCIES,
  BANNED_DEPENDENCY_PREFIXES,
  PROVIDER_FILE,
  boundaryViolations,
  declaresAiBinding,
  findBannedDependencies,
  findWranglerConfigs,
  listSourceFiles,
  parseJsonc,
} from "../../scripts/audit-ai";

describe("AI SDK dependencies", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };

  it("depends on no AI SDK: OpenRouter is called with fetch", () => {
    for (const banned of ["@blocknote/xl-ai", "openai", "@anthropic-ai/sdk", "langchain", "ai"])
      expect(deps[banned]).toBeUndefined();
    expect(findBannedDependencies(pkg)).toEqual([]);
  });

  it("exposes the audit script and no longer the retired one", () => {
    expect(pkg.scripts["audit:ai"]).toBeDefined();
    expect(pkg.scripts["audit:no-ai"]).toBeUndefined();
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
      "@openrouter/sdk",
    ])
      expect(BANNED_DEPENDENCIES).toContain(name);
  });

  it("bans AI SDK scopes by prefix", () => {
    expect(BANNED_DEPENDENCY_PREFIXES).toEqual([
      "@ai-sdk/",
      "@anthropic-ai/",
      "@langchain/",
      "@mistralai/",
      "@openrouter/",
    ]);
    const found = findBannedDependencies({
      dependencies: { "@ai-sdk/openai": "^1.0.0", "@mistralai/mistralai": "^1.0.0", react: "^19" },
      devDependencies: { "@anthropic-ai/claude-code": "^1.0.0", "@ai-sdk-not": "^1.0.0" },
      peerDependencies: { ai: "^4.0.0" },
      optionalDependencies: { "@openrouter/agent": "^1.0.0" },
    });
    expect(found).toEqual([
      "@ai-sdk/openai",
      "@anthropic-ai/claude-code",
      "@mistralai/mistralai",
      "@openrouter/agent",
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

describe("provider boundary", () => {
  it("lets the provider file do what only it may", () => {
    expect(
      boundaryViolations(
        PROVIDER_FILE,
        'const key = env().OPENROUTER_API_KEY;\nfetch("https://openrouter.ai/api/v1/chat/completions");',
      ),
    ).toEqual([]);
  });

  it("flags an API call, a key read and a direct provider host anywhere else", () => {
    const found = boundaryViolations(
      "src/server/somewhere.ts",
      [
        'fetch("https://openrouter.ai/api/v1/models");',
        "const k = env().OPENROUTER_API_KEY;",
        'const k2 = process.env["OPENROUTER_API_KEY"];',
        'fetch("https://api.openai.com/v1/chat/completions");',
      ].join("\n"),
    );
    expect(found.map((v) => v.line)).toEqual([1, 2, 3, 4]);
    expect(found[0]?.reason).toMatch(/OpenRouter API/);
    expect(found[1]?.reason).toMatch(/key/);
    expect(found[3]?.reason).toMatch(/api\.openai\.com/);
  });

  it("allows naming the variable and linking to a model's public page", () => {
    expect(
      boundaryViolations(
        "src/ui/admin/ai/status.tsx",
        [
          "type Env = { OPENROUTER_API_KEY?: string };",
          "<code>npx wrangler secret put OPENROUTER_API_KEY</code>",
          '<a href="https://openrouter.ai/anthropic/claude-sonnet-5.5">View on OpenRouter</a>',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("holds for every source file in the repo", () => {
    const files = listSourceFiles();
    expect(files).toContain(PROVIDER_FILE);
    const violations = files.flatMap((file) =>
      boundaryViolations(file, readFileSync(file, "utf8")),
    );
    expect(violations).toEqual([]);
  });
});
