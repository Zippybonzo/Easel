import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Keeps AI inside its box. Easel's AI is optional, off until a platform admin turns it on, and
 * goes through exactly one provider (OpenRouter) from exactly one file. This fails the build if:
 *
 *   1. an AI SDK is added as a dependency. Easel talks to OpenRouter with `fetch`; an SDK would
 *      be the biggest thing in the Worker bundle, and bundle size is start-up time and money;
 *   2. a wrangler config declares an `ai` binding (Workers AI is a second provider, with a
 *      second bill and a second place prompts go);
 *   3. any source file other than src/server/ai/openrouter.ts calls OpenRouter, reads its key,
 *      or reaches a model provider's API directly.
 */

export const BANNED_DEPENDENCIES = [
  "@blocknote/xl-ai",
  "@cloudflare/ai",
  "@google/genai",
  "@google/generative-ai",
  "@huggingface/inference",
  "@openrouter/agent",
  "@openrouter/sdk",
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

export const BANNED_DEPENDENCY_PREFIXES = [
  "@ai-sdk/",
  "@anthropic-ai/",
  "@langchain/",
  "@mistralai/",
  "@openrouter/",
];

/** The one file allowed to call OpenRouter and read its key. */
export const PROVIDER_FILE = "src/server/ai/openrouter.ts";

/** Where application code lives. Scripts, tests and docs may mention providers freely. */
export const SOURCE_ROOTS = ["src", "app", "worker", "middleware.ts"];

/** Model providers' own API hosts: reaching one directly would bypass the OpenRouter boundary. */
export const DIRECT_PROVIDER_HOSTS = [
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
  "api.mistral.ai",
  "api.groq.com",
  "api.cohere.com",
  "api.cohere.ai",
  "api.deepseek.com",
  "api.x.ai",
  "api.together.xyz",
  "api.replicate.com",
  "api-inference.huggingface.co",
];

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const WRANGLER_CONFIG = /^wrangler(\..+)?\.jsonc?$/;
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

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

export type BoundaryViolation = { file: string; line: number; reason: string };

/**
 * What one source file does that only the provider file may do. Pure, so it can be tested
 * without touching the disk.
 */
export function boundaryViolations(file: string, source: string): BoundaryViolation[] {
  if (file === PROVIDER_FILE) return [];
  const out: BoundaryViolation[] = [];
  const lines = source.split("\n");
  lines.forEach((text, index) => {
    const line = index + 1;
    // The API itself, as opposed to a link to a model's public page on openrouter.ai.
    if (/openrouter\.ai\/api\b/i.test(text))
      out.push({ file, line, reason: "calls the OpenRouter API outside the provider file" });
    // Reading the key (`env().OPENROUTER_API_KEY`, `process.env.OPENROUTER_API_KEY`). Naming the
    // variable in a type or in setup instructions shown to an admin is fine.
    if (/\.OPENROUTER_API_KEY\b/.test(text) || /\[\s*["']OPENROUTER_API_KEY["']\s*\]/.test(text))
      out.push({ file, line, reason: "reads the OpenRouter key outside the provider file" });
    for (const host of DIRECT_PROVIDER_HOSTS)
      if (text.includes(host))
        out.push({ file, line, reason: `reaches ${host} directly instead of through OpenRouter` });
  });
  return out;
}

export function listSourceFiles(roots = SOURCE_ROOTS, base = "."): string[] {
  const out: string[] = [];
  const walk = (relative: string) => {
    const full = join(base, relative);
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(full);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      for (const entry of readdirSync(full)) {
        if (entry === "node_modules" || entry.startsWith(".")) continue;
        walk(join(relative, entry));
      }
    } else if (SOURCE_FILE.test(relative)) out.push(relative.split("\\").join("/"));
  };
  for (const root of roots) walk(root);
  return out.sort();
}

function run(): boolean {
  let failed = false;

  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  for (const banned of findBannedDependencies(pkg)) {
    console.error(`✗ AI SDK dependency: ${banned} (Easel calls OpenRouter with fetch)`);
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

  for (const file of listSourceFiles()) {
    for (const violation of boundaryViolations(file, readFileSync(file, "utf8"))) {
      console.error(`✗ ${violation.file}:${violation.line} ${violation.reason}`);
      failed = true;
    }
  }

  return failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (run()) {
    console.error(`\nAI has left its box. Every provider call belongs in ${PROVIDER_FILE}.`);
    process.exit(1);
  }
  console.log("✓ no AI SDKs, no ai bindings, and one file talks to the provider");
}
