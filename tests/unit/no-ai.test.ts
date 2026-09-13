import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("no AI features", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };

  it("does not depend on any AI package", () => {
    for (const banned of ["@blocknote/xl-ai", "openai", "@anthropic-ai/sdk", "langchain"])
      expect(deps[banned]).toBeUndefined();
  });

  it("exposes an audit script", () => {
    expect(pkg.scripts["audit:no-ai"]).toBeDefined();
  });
});
