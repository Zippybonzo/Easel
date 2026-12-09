/**
 * How the app should treat updates. Kept free of Electron so it can be tested on its own.
 *
 * - `off`: no checks (development builds, or EASEL_DISABLE_UPDATES=1).
 * - `notify`: check, but don't download. Used for macOS builds that aren't Developer ID signed:
 *   Squirrel.Mac can only install into a properly signed app, so the user downloads from the
 *   release page instead.
 * - `install`: check, download in the background, and install on restart or quit.
 */
export type UpdateMode = "off" | "notify" | "install";

export type UpdateModeInput = {
  isPackaged: boolean;
  platform: NodeJS.Platform;
  /** `easelUnsignedMac` from the packaged package.json (set by CI with extraMetadata). */
  unsignedMac: boolean;
  env: Partial<Record<string, string>>;
};

export function updateMode({
  isPackaged,
  platform,
  unsignedMac,
  env,
}: UpdateModeInput): UpdateMode {
  if (!isPackaged || env.EASEL_DISABLE_UPDATES === "1") return "off";
  if (platform === "darwin" && unsignedMac) return "notify";
  return "install";
}

/** electron-builder's extraMetadata may come back as a boolean or as the string "true". */
export function unsignedMacFrom(pkg: unknown): boolean {
  if (!pkg || typeof pkg !== "object") return false;
  const flag = (pkg as { easelUnsignedMac?: unknown }).easelUnsignedMac;
  return flag === true || flag === "true";
}

/** Where people download a release by hand: GitHub's latest release, whatever its tag. */
export const RELEASES_URL = "https://github.com/Zippybonzo/Easel/releases/latest";
export const UPDATE_FIRST_CHECK_MS = 10_000;
export const UPDATE_CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/** The release page for one version: the desktop builds are tagged desktop-v<version>. */
export function releasePageUrl(version: string): string | null {
  return isVersion(version)
    ? `https://github.com/Zippybonzo/Easel/releases/tag/desktop-v${version}`
    : null;
}

/** GitHub's "latest release" API, for the notes shown on the update card. */
export const LATEST_RELEASE_API = "https://api.github.com/repos/Zippybonzo/Easel/releases/latest";

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function isVersion(value: string): boolean {
  return VERSION.test(value);
}

/**
 * Whether version `a` is newer than `b` (semver-ish: major, minor, patch, then a release beats a
 * prerelease of the same numbers). Anything that doesn't parse is never newer.
 */
export function isNewer(a: string, b: string): boolean {
  const x = VERSION.exec(a);
  const y = VERSION.exec(b);
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(x[i]) - Number(y[i]);
    if (diff !== 0) return diff > 0;
  }
  const pre = x[4];
  const other = y[4];
  if (!pre && !other) return false;
  if (!pre) return true;
  if (!other) return false;
  return pre > other;
}

const MAX_NOTES = 4;
const MAX_NOTE_CHARS = 90;

/**
 * A release body (GitHub-flavoured markdown) as at most four short plain-text lines: the list
 * items if it has any, otherwise its first lines. Headings, images, rules and link targets go.
 */
export function notesFrom(body: string): string[] {
  const text = body
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, "");
  const lines = text.split("\n").map((line) => line.trim());
  const isHeading = (line: string) => /^#{1,6}\s/.test(line) || /^(?:[-*_]\s*){3,}$/.test(line);
  const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/;

  const items = lines.flatMap((line) => {
    const match = item.exec(line);
    return match ? [match[1]!] : [];
  });
  const source = items.length
    ? items
    : lines.filter((line) => line && !isHeading(line) && !line.startsWith(">"));

  const out: string[] = [];
  for (const raw of source) {
    const clean = plainLine(raw);
    if (!clean || /^full changelog\b/i.test(clean) || out.includes(clean)) continue;
    out.push(clean.length > MAX_NOTE_CHARS ? `${clean.slice(0, cutAt(clean))}…` : clean);
    if (out.length === MAX_NOTES) break;
  }
  return out;
}

function plainLine(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<?https?:\/\/\S+>?/g, "")
    .replace(/\[[ xX]\]\s*/, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(^|\s)[*_]([^*_\s][^*_]*)[*_](?=\s|$|[.,;:!?)])/g, "$1$2")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

/** Where to cut a note to fit: the last word boundary before the limit, or the limit itself. */
function cutAt(text: string): number {
  const limit = MAX_NOTE_CHARS - 1;
  const space = text.lastIndexOf(" ", limit);
  return space > MAX_NOTE_CHARS / 2 ? space : limit;
}

/**
 * The notes from GitHub's "latest release" JSON, or none when it's a different release than the
 * update's version (the latest release isn't always this desktop build).
 */
export function releaseNotesFrom(json: unknown, version: string): string[] {
  if (!json || typeof json !== "object") return [];
  const { tag_name: tag, body } = json as { tag_name?: unknown; body?: unknown };
  if (typeof tag !== "string" || typeof body !== "string") return [];
  const tagVersion = tag.replace(/^desktop-/, "").replace(/^v/, "");
  if (tagVersion !== version) return [];
  return notesFrom(body);
}
