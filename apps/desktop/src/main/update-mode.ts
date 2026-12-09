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
