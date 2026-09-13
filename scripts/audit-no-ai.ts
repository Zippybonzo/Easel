import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const BANNED_DEPENDENCIES = [
  "@blocknote/xl-ai",
  "openai",
  "@anthropic-ai/sdk",
  "anthropic",
  "langchain",
  "@google/generative-ai",
  "replicate",
];

const BANNED_STRINGS = ["Ask AI", "ask ai", "AI autofill", "xl-ai", "openai", "gpt-4", "claude-3"];

const ALLOWLIST = ["scripts/audit-no-ai.ts", "docs/", "README.md", "tests/unit/no-ai.test.ts"];

let failed = false;

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
for (const banned of BANNED_DEPENDENCIES) {
  if (deps[banned]) {
    console.error(`✗ banned dependency: ${banned}`);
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

if (failed) {
  console.error("\nAI references found. Easel ships with no AI features.");
  process.exit(1);
}
console.log("✓ no AI dependencies or references found");
