import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const BANNED_DEPENDENCIES = [
  "@blocknote/xl-ai",
  "@cloudflare/ai",
  "@google/genai",
  "@google/generative-ai",
  "@huggingface/inference",
  "@anthropic-ai/sdk",
  "ai",
  "anthropic",
  "cohere-ai",
  "groq-sdk",
  "langchain",
  "ollama",
  "openai",
  "replicate",
  "workers-ai-provider",
];

export const BANNED_DEPENDENCY_PREFIXES = ["@ai-sdk/", "@anthropic-ai/", "@mistralai/"];

export const BANNED_STRINGS = [
  "Ask AI",
  "ask ai",
  "AI autofill",
  "xl-ai",
  "openai",
  "gpt-4",
  "claude-3",
];

export const ALLOWLIST = [
  "scripts/audit-no-ai.ts",
  "docs/",
  "README.md",
  "tests/unit/no-ai.test.ts",
];

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const WRANGLER_CONFIG = /^wrangler(\..+)?\.jsonc?$/;

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function findBannedDependencies(pkg: Json): string[] {
  const found = new Set<string>();
  for (const field of DEPENDENCY_FIELDS) {
    const block = pkg[field];
    if (!isRecord(block)) continue;
    for (const name of Object.keys(block)) {
      if (
        BANNED_DEPENDENCIES.includes(name) ||
        BANNED_DEPENDENCY_PREFIXES.some((prefix) => name.startsWith(prefix))
      )
        found.add(name);
    }
  }
  return [...found].sort();
}

export function parseJsonc(text: string): unknown {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
    } else if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      if (ch === "}" || ch === "]") out = out.replace(/,\s*$/, "");
      out += ch;
      i++;
    }
  }
  return JSON.parse(out);
}

export function declaresAiBinding(config: unknown): boolean {
  if (!isRecord(config)) return false;
  if ("ai" in config) return true;
  const environments = config.env;
  return (
    isRecord(environments) && Object.values(environments).some((e) => isRecord(e) && "ai" in e)
  );
}

export function findWranglerConfigs(dir = "."): string[] {
  return readdirSync(dir)
    .filter((file) => WRANGLER_CONFIG.test(file))
    .sort();
}

function run(): boolean {
  let failed = false;

  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  for (const banned of findBannedDependencies(pkg)) {
    console.error(`✗ banned dependency: ${banned}`);
    failed = true;
  }

  for (const file of findWranglerConfigs()) {
    let config: unknown;
    try {
      config = parseJsonc(readFileSync(file, "utf8"));
    } catch (error) {
      console.error(`✗ could not parse ${file}: ${(error as Error).message}`);
      failed = true;
      continue;
    }
    if (declaresAiBinding(config)) {
      console.error(`✗ ${file} declares an ai binding`);
      failed = true;
    }
  }

  for (const needle of BANNED_STRINGS) {
    let output = "";
    try {
      output = execFileSync(
        "grep",
        [
          "-ril",
          "--exclude-dir=node_modules",
          "--exclude-dir=.next",
          "--exclude-dir=.open-next",
          "--exclude-dir=.git",
          "--exclude-dir=.claude",
          "--exclude-dir=.wrangler",
          "--exclude=pnpm-lock.yaml",
          needle,
          ".",
        ],
        { encoding: "utf8" },
      );
    } catch {
      continue;
    }
    const hits = output
      .split("\n")
      .map((line) => line.replace(/^\.\//, ""))
      .filter(Boolean)
      .filter((file) => !ALLOWLIST.some((allowed) => file.startsWith(allowed)));
    for (const file of hits) {
      console.error(`✗ banned string "${needle}" in ${file}`);
      failed = true;
    }
  }

  return failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (run()) {
    console.error("\nAI references found. Easel ships with no AI features.");
    process.exit(1);
  }
  console.log("✓ no AI dependencies, bindings or references found");
}
