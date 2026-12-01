export const WORKSPACE_SCREENS = [
  "search",
  "inbox",
  "trash",
  "updates",
  "templates",
  "calendar",
  "mail",
  "settings",
] as const;

export type WorkspaceScreen = (typeof WORKSPACE_SCREENS)[number];

export function workspacePath(slug: string, sub?: string): string {
  const base = `/w/${encodeURIComponent(slug)}`;
  const rest = (sub ?? "").replace(/^\/+/, "");
  return rest ? `${base}/${rest}` : base;
}

export function parseWorkspacePath(pathname: string): { slug: string; sub: string } | null {
  const match = /^\/w\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (!match) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[1] as string);
  } catch {
    return null;
  }
  return { slug, sub: (match[2] ?? "").replace(/\/+$/, "") };
}

export function isWorkspaceHome(pathname: string, slug: string): boolean {
  const home = workspacePath(slug);
  return pathname === home || pathname === `${home}/`;
}

export function isWorkspaceScreen(pathname: string, slug: string, screen: WorkspaceScreen) {
  const base = workspacePath(slug, screen);
  return pathname === base || pathname.startsWith(`${base}/`);
}

export function settingsTabFromPath(pathname: string): string | null {
  const parsed = parseWorkspacePath(pathname);
  if (!parsed) return null;
  const [screen, tab] = parsed.sub.split("/");
  if (screen !== "settings") return null;
  return tab || "account";
}

export const isSettingsPath = (pathname: string): boolean => settingsTabFromPath(pathname) !== null;

const normalizeSearch = (search: string): string => {
  if (!search || search === "?") return "";
  return search.startsWith("?") ? search : `?${search}`;
};

export function legacyScreen(pathname: string): WorkspaceScreen | null {
  const first = pathname.split("/").filter(Boolean)[0];
  return WORKSPACE_SCREENS.find((s) => s === first) ?? null;
}

export function legacyScreenTarget(slug: string, pathname: string, search = ""): string | null {
  if (!legacyScreen(pathname)) return null;
  const rest = pathname.split("/").filter(Boolean).join("/");
  return `${workspacePath(slug, rest)}${normalizeSearch(search)}`;
}

export function rootTarget(slug: string | null | undefined): string {
  return slug ? workspacePath(slug) : "/welcome";
}

/** The landing page's sign-in link, carrying a `redirect` it was given through to /login. */
export function landingLoginHref(redirect?: string | null): string {
  return redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : "/login";
}

export function loginTarget(pathname = "/", search = ""): string {
  if (pathname === "/" && !normalizeSearch(search)) return "/login";
  return `/login?redirect=${encodeURIComponent(`${pathname}${normalizeSearch(search)}`)}`;
}

export type LegacyDecision =
  | { kind: "landing" }
  | { kind: "login"; location: string }
  | { kind: "welcome"; location: string }
  | { kind: "redirect"; location: string };

export function decideLegacyRedirect(input: {
  signedIn: boolean;
  slug: string | null | undefined;
  pathname: string;
  search?: string;
}): LegacyDecision {
  const { signedIn, slug, pathname, search = "" } = input;
  if (!signedIn && pathname === "/") return { kind: "landing" };
  if (!signedIn) return { kind: "login", location: loginTarget(pathname, search) };
  if (!slug) return { kind: "welcome", location: "/welcome" };
  if (pathname === "/") return { kind: "redirect", location: rootTarget(slug) };
  const target = legacyScreenTarget(slug, pathname, search);
  return { kind: "redirect", location: target ?? rootTarget(slug) };
}
