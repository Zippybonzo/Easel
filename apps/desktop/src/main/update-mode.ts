/**
 * How the app should treat updates. Kept free of Electron so it can be tested on its own.
 *
 * - `off`: no checks (development builds, or EASEL_DISABLE_UPDATES=1).
 * - `notify`: check, but don't download. Used for macOS builds that aren't Developer ID signed:
 *   Squirrel.Mac can only install into a properly signed app, so the user downloads from the
 *   download page instead.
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

/**
 * Easel's release server: the Worker that serves every installer, the update feed and the
 * download page (apps/web/src/server/desktop). The app always updates from here, whichever
 * server you sign in to, so a server you only use can never hand you a different app.
 * electron-builder.yml's `publish.url` names the same place, for the metadata it writes.
 */
export const RELEASE_SERVER = "https://easel.zippee.me";
export const UPDATE_FIRST_CHECK_MS = 10_000;
export const UPDATE_CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/**
 * The release server to use: RELEASE_SERVER, or EASEL_UPDATE_SERVER when it's an https origin
 * (or http on localhost, for trying a release against `pnpm dev`). Anything else is ignored.
 */
export function releaseServer(env: Partial<Record<string, string>>): string {
  const raw = env.EASEL_UPDATE_SERVER?.trim();
  if (!raw) return RELEASE_SERVER;
  try {
    const url = new URL(raw);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol === "https:" || (url.protocol === "http:" && local)) return url.origin;
  } catch {}
  return RELEASE_SERVER;
}

/** electron-updater's generic feed: latest*.yml, blockmaps and the installers themselves. */
export const feedUrl = (server: string) => `${server}/desktop/update`;

/** The newest release's description, for the notes on the update card. */
export const releaseFeedUrl = (server: string) => `${server}/desktop/release.json`;

/** Where people download a release by hand. */
export const downloadPageUrl = (server: string) => `${server}/download`;

/** What's new in `version`: the download page's notes (validated; anything else is null). */
export function releasePageUrl(server: string, version: string): string | null {
  return isVersion(version) ? `${downloadPageUrl(server)}#whats-new` : null;
}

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
