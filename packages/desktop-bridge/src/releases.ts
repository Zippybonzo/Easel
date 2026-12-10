/**
 * Easel Desktop's releases, as Easel's servers publish them.
 *
 * The Worker serves every installer and the electron-updater feed from R2 under `/desktop/`
 * (apps/web/src/server/desktop), and describes the newest release at `/desktop/release.json`.
 * The download page reads that description, and so does the app, for the notes on its update
 * card. Both sides read it through the types and helpers here, so neither can drift.
 *
 * Nothing in this file touches Node, Electron or the DOM.
 */

export type DesktopOS = "mac" | "windows" | "linux";
export type DesktopArch = "arm64" | "x64";
/** dmg, exe, AppImage and deb are installers; zip is the Mac update package. */
export type DesktopKind = "dmg" | "zip" | "exe" | "appimage" | "deb";

/** A file as it was published (the record in R2), before anything is worked out from its name. */
export type PublishedFile = {
  name: string;
  size: number;
  /** Hex SHA-256 of the file, shown on the download page so people can check what they got. */
  sha256?: string | null;
};

/** What the publish script stores for a release (`desktop/latest/release.json` in R2). */
export type PublishedRelease = {
  version: string;
  /** ISO time. */
  publishedAt: string;
  /** The release's notes, as GitHub-flavoured markdown. May be empty. */
  notes: string;
  /** The Mac builds are signed ad hoc, not with a Developer ID (see update-mode.ts). */
  unsignedMac: boolean;
  files: PublishedFile[];
};

export type DesktopDownload = {
  os: DesktopOS;
  arch: DesktopArch;
  kind: DesktopKind;
  file: string;
  /** Absolute. */
  url: string;
  size: number;
  sha256: string | null;
};

/** `GET /desktop/release.json`: the newest release, with absolute download links. */
export type DesktopReleaseFeed = {
  version: string;
  publishedAt: string;
  notes: string;
  unsignedMac: boolean;
  downloads: DesktopDownload[];
};

/** A file name the server will serve: no paths, nothing hidden, nothing odd. */
export const SAFE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$/;

/** electron-updater's feed files (latest.yml, latest-mac.yml, latest-linux-arm64.yml, …). */
export const FEED_FILE = /^latest(?:-[a-z0-9]+){0,2}\.yml$/;

/**
 * What a file is, from its name (electron-builder.yml's artifactName patterns). Anything that
 * isn't an installer or a Mac update zip, such as a blockmap or a feed file, is null.
 *
 * electron-builder spells x64 as x86_64 in AppImage names and amd64 in deb names, so every
 * spelling is accepted; a name with no architecture in it is taken to be x64.
 */
export function classifyFile(name: string): Pick<DesktopDownload, "os" | "arch" | "kind"> | null {
  if (!SAFE_FILE_NAME.test(name) || name.endsWith(".blockmap")) return null;
  const lower = name.toLowerCase();
  const tokens = lower.split(/[-_.]/);
  const arch: DesktopArch = tokens.some((t) => t === "arm64" || t === "aarch64") ? "arm64" : "x64";
  if (lower.endsWith(".dmg")) return { os: "mac", arch, kind: "dmg" };
  if (lower.endsWith(".exe")) return { os: "windows", arch, kind: "exe" };
  if (lower.endsWith(".appimage")) return { os: "linux", arch, kind: "appimage" };
  if (lower.endsWith(".deb")) return { os: "linux", arch, kind: "deb" };
  if (lower.endsWith(".zip") && tokens.includes("mac")) return { os: "mac", arch, kind: "zip" };
  return null;
}

/** The order downloads are listed in: by OS, the usual installer first, then Apple silicon/x64. */
const KIND_ORDER: DesktopKind[] = ["dmg", "exe", "appimage", "deb", "zip"];
const OS_ORDER: DesktopOS[] = ["mac", "windows", "linux"];

/** A stored release as served: every installer it has, with links under `base` (no slash at the end). */
export function feedFromRelease(release: PublishedRelease, base: string): DesktopReleaseFeed {
  const downloads: DesktopDownload[] = [];
  for (const file of release.files) {
    const kind = classifyFile(file.name);
    if (!kind) continue;
    downloads.push({
      ...kind,
      file: file.name,
      url: `${base}/${encodeURIComponent(file.name)}`,
      size: file.size,
      sha256: file.sha256 ?? null,
    });
  }
  downloads.sort(
    (a, b) =>
      OS_ORDER.indexOf(a.os) - OS_ORDER.indexOf(b.os) ||
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      // Apple silicon and arm64 lead on a Mac; x64 leads everywhere else.
      (a.os === "mac" ? (a.arch === "arm64" ? -1 : 1) : a.arch === "x64" ? -1 : 1),
  );
  return {
    version: release.version,
    publishedAt: release.publishedAt,
    notes: release.notes,
    unsignedMac: release.unsignedMac,
    downloads,
  };
}

/** Whether `json` looks like a stored release (it came from R2 or another server). */
export function isPublishedRelease(json: unknown): json is PublishedRelease {
  if (!json || typeof json !== "object") return false;
  const r = json as Partial<PublishedRelease>;
  return (
    typeof r.version === "string" &&
    typeof r.publishedAt === "string" &&
    typeof r.notes === "string" &&
    Array.isArray(r.files) &&
    r.files.every(
      (f) => f && typeof f === "object" && typeof f.name === "string" && typeof f.size === "number",
    )
  );
}

/**
 * The installer a computer should get: on a Mac the disk image for its chip, on Windows the
 * setup for its architecture, on Linux the AppImage (which updates itself; the .deb doesn't).
 * Falls back to the other architecture when a build is missing.
 */
export function pickDownload(
  downloads: DesktopDownload[],
  os: DesktopOS,
  arch: DesktopArch | null,
  kind?: DesktopKind,
): DesktopDownload | null {
  const want = kind ?? ({ mac: "dmg", windows: "exe", linux: "appimage" } as const)[os];
  const preferred: DesktopArch = arch ?? (os === "mac" ? "arm64" : "x64");
  const candidates = downloads.filter((d) => d.os === os && d.kind === want);
  return candidates.find((d) => d.arch === preferred) ?? candidates[0] ?? null;
}

/* Release notes */

export type NotesOptions = { max?: number; maxChars?: number };

/**
 * A release body (GitHub-flavoured markdown) as a few short plain-text lines: its list items if
 * it has any, otherwise its first lines. Headings, images, rules and link targets go.
 */
export function notesFrom(body: string, { max = 4, maxChars = 90 }: NotesOptions = {}): string[] {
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
    out.push(clean.length > maxChars ? `${clean.slice(0, cutAt(clean, maxChars))}…` : clean);
    if (out.length === max) break;
  }
  return out;
}

function plainLine(line: string): string {
  return (
    line
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<?https?:\/\/\S+>?/g, "")
      .replace(/\[[ xX]\]\s*/, "")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/(\*\*|__)(.*?)\1/g, "$2")
      .replace(/(^|\s)[*_]([^*_\s][^*_]*)[*_](?=\s|$|[.,;:!?)])/g, "$1$2")
      // GitHub's generated notes end each item with "by @someone in" once the link has gone.
      .replace(/\s+by @[\w-]+(?:\s+in)?\s*$/, "")
      .replace(/\s+/g, " ")
      .replace(/\s+([.,;:!?])/g, "$1")
      .trim()
  );
}

/** Where to cut a note to fit: the last word boundary before the limit, or the limit itself. */
function cutAt(text: string, maxChars: number): number {
  const limit = maxChars - 1;
  const space = text.lastIndexOf(" ", limit);
  return space > maxChars / 2 ? space : limit;
}

/**
 * The notes for `version` from a release feed, or none when the feed describes a different
 * release (a newer one may have gone out since the update was found).
 */
export function feedNotesFor(json: unknown, version: string, options?: NotesOptions): string[] {
  if (!json || typeof json !== "object") return [];
  const { version: feedVersion, notes } = json as { version?: unknown; notes?: unknown };
  if (typeof feedVersion !== "string" || typeof notes !== "string") return [];
  if (feedVersion.replace(/^v/, "") !== version.replace(/^v/, "")) return [];
  return notesFrom(notes, options);
}
