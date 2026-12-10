// Publishes an Easel Desktop release to Easel's servers: uploads the installers, update zips,
// blockmaps and electron-updater feed into R2, where the Worker serves them
// (src/server/desktop). CI runs this after the desktop build (.github/workflows/desktop.yml);
// it works the same by hand, with wrangler logged in to the account:
//
//   pnpm web desktop:publish --dir ./dist [--notes notes.md] [--unsigned-mac] [--version 0.2.0]
//                            [--bucket easel-files] [--local] [--dry-run]
//
// Every file goes up before the feed and release.json, which go last, so installed copies and
// the download page see the new release only once all of it is there.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  FEED_FILE,
  type PublishedRelease,
  SAFE_FILE_NAME,
  classifyFile,
} from "@easel/desktop-bridge/releases";

const FILES_PREFIX = "desktop/files/";
const LATEST_PREFIX = "desktop/latest/";

type Args = {
  dir: string;
  notes: string | null;
  unsignedMac: boolean;
  version: string | null;
  bucket: string;
  local: boolean;
  dryRun: boolean;
};

function parseArgs(argv: string[]): Args {
  const args: Args = {
    dir: "",
    notes: null,
    unsignedMac: false,
    version: null,
    bucket: "easel-files",
    local: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => {
      const v = argv[++i];
      if (!v) throw new Error(`${flag} needs a value`);
      return v;
    };
    if (flag === "--") continue;
    if (flag === "--dir") args.dir = value();
    else if (flag === "--notes") args.notes = value();
    else if (flag === "--unsigned-mac") args.unsignedMac = true;
    else if (flag === "--version") args.version = value();
    else if (flag === "--bucket") args.bucket = value();
    else if (flag === "--local") args.local = true;
    else if (flag === "--dry-run") args.dryRun = true;
    else throw new Error(`Unknown option ${flag}`);
  }
  if (!args.dir) throw new Error("--dir is required: the folder with the built installers");
  return args;
}

/** Every file under `dir`, however deep (CI's artifacts arrive one folder per version). */
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : entry.isFile() ? [path] : [];
  });
}

function sha256(path: string): Promise<string> {
  return new Promise((done, fail) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => done(hash.digest("hex")))
      .on("error", fail);
  });
}

const CONTENT_TYPES: Record<string, string> = {
  yml: "text/yaml",
  json: "application/json",
  dmg: "application/x-apple-diskimage",
  zip: "application/zip",
  exe: "application/vnd.microsoft.portable-executable",
  appimage: "application/vnd.appimage",
  deb: "application/vnd.debian.binary-package",
};

const contentType = (name: string) =>
  CONTENT_TYPES[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";

function upload(args: Args, key: string, path: string, cacheControl: string) {
  const command = [
    "r2",
    "object",
    "put",
    `${args.bucket}/${key}`,
    "--file",
    path,
    "--content-type",
    contentType(key),
    "--cache-control",
    cacheControl,
    args.local ? "--local" : "--remote",
  ];
  console.log(`  ↑ ${key}`);
  if (args.dryRun) return;
  const wrangler = resolve("node_modules/.bin/wrangler");
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync(wrangler, command, { stdio: ["ignore", "ignore", "inherit"] });
      return;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(`    retrying (${attempt})…`);
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const paths = walk(resolve(args.dir));
  const byName = new Map<string, string>();
  for (const path of paths) {
    const name = basename(path);
    if (!SAFE_FILE_NAME.test(name)) continue;
    if (byName.has(name)) throw new Error(`${name} is in the folder twice`);
    byName.set(name, path);
  }

  const feeds = [...byName.keys()].filter((name) => FEED_FILE.test(name));
  const shipped = [...byName.keys()].filter(
    (name) => classifyFile(name) || name.endsWith(".blockmap") || name.endsWith(".zip"),
  );
  const installers = shipped.filter((name) => classifyFile(name));
  if (!installers.length) throw new Error(`No installers in ${args.dir}`);
  if (!feeds.length) throw new Error(`No latest*.yml in ${args.dir}`);

  const version =
    args.version?.replace(/^v/, "") ??
    /^version:\s*['"]?([^'"\s]+)/m.exec(readFileSync(byName.get(feeds[0]!)!, "utf8"))?.[1];
  if (!version) throw new Error("Couldn't tell the version; pass --version");
  for (const feed of feeds) {
    const text = readFileSync(byName.get(feed)!, "utf8");
    const own = /^version:\s*['"]?([^'"\s]+)/m.exec(text)?.[1];
    if (own !== version) throw new Error(`${feed} is for ${own}, not ${version}`);
    // Everything the feed points at has to be there, or installed copies would fail to update.
    for (const [, url] of text.matchAll(/^\s*-?\s*(?:url|path):\s*['"]?([^'"\s]+)/gm)) {
      if (!shipped.includes(url!))
        throw new Error(`${feed} lists ${url}, which isn't in ${args.dir}`);
    }
  }

  console.log(
    `Publishing Easel Desktop ${version} to ${args.bucket}${args.local ? " (local)" : ""}`,
  );
  const files: PublishedRelease["files"] = [];
  for (const name of shipped.sort()) {
    const path = byName.get(name)!;
    upload(args, `${FILES_PREFIX}${name}`, path, "public, max-age=31536000, immutable");
    if (classifyFile(name)) {
      files.push({ name, size: statSync(path).size, sha256: await sha256(path) });
    }
  }
  for (const name of feeds.sort()) {
    upload(args, `${LATEST_PREFIX}${name}`, byName.get(name)!, "public, max-age=60");
  }

  const release: PublishedRelease = {
    version,
    publishedAt: new Date().toISOString(),
    notes: args.notes ? readFileSync(args.notes, "utf8").trim() : "",
    unsignedMac: args.unsignedMac,
    files,
  };
  const temp = join(mkdtempSync(join(tmpdir(), "easel-release-")), "release.json");
  writeFileSync(temp, `${JSON.stringify(release, null, 2)}\n`);
  upload(args, `desktop/releases/${version}/release.json`, temp, "public, max-age=60");
  upload(args, `${LATEST_PREFIX}release.json`, temp, "public, max-age=60");
  console.log(`Easel Desktop ${version} is live: ${files.length} downloads.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
