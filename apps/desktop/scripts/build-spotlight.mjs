// Builds the Core Spotlight addon (native/spotlight) for Easel Desktop's Electron, for both Mac
// architectures, and joins them into one universal build/native/spotlight.node that
// electron-builder ships in the app's Resources. macOS only (it needs Xcode's command line
// tools); elsewhere it does nothing, and the app runs without Spotlight.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("spotlight: not on macOS, skipped");
  process.exit(0);
}

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "native/spotlight");
const electron = require("electron/package.json").version;
const gyp = require.resolve("node-gyp/bin/node-gyp.js");
const scratch = mkdtempSync(join(tmpdir(), "easel-spotlight-"));

const built = [];
for (const arch of ["arm64", "x64"]) {
  execFileSync(
    process.execPath,
    [
      gyp,
      "rebuild",
      `--target=${electron}`,
      `--arch=${arch}`,
      "--dist-url=https://electronjs.org/headers",
    ],
    { cwd: source, stdio: "inherit" },
  );
  const out = join(scratch, `${arch}.node`);
  copyFileSync(join(source, "build/Release/spotlight.node"), out);
  built.push(out);
}

const target = join(root, "build/native/spotlight.node");
mkdirSync(dirname(target), { recursive: true });
execFileSync("lipo", ["-create", "-output", target, ...built], { stdio: "inherit" });
rmSync(scratch, { recursive: true, force: true });
rmSync(join(source, "build"), { recursive: true, force: true });
console.log(`spotlight: wrote ${target} for Electron ${electron}`);
