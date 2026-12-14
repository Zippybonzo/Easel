"use client";

import { createPagesSignalHandler } from "@/collab/pages-signal";
import type { ResolvedFormat } from "@/lib/active-format";
import { api, setApiWorkspace } from "@/lib/fetcher";
import type { FormatPrefs } from "@/lib/personal-format";
import { readStorage, removeStorage, writeStorage } from "@/lib/storage";
import {
  CUSTOM_PREFIX,
  type CustomTheme,
  MAX_CUSTOM_THEMES,
  christmasActive,
  customThemeColor,
  customThemeVars,
  parseCustomThemes,
} from "@/lib/themes";
import { markWsBlocked, onWsHealth, probeWebSocket, wsBlocked } from "@/lib/ws-health";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConfirmProvider } from "../confirm";
import { ToastProvider } from "../toast";
import { TooltipProvider } from "../tooltip";
import { FormatProvider } from "./format-provider";
import { workspaceShown } from "./workspace-switch";

export type CurrentUser = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  email: string | null;
  role: "owner" | "admin" | "member" | "guest";
  color: string;
  /** Signs in without Discord: can set their own picture. */
  localAccount?: boolean;
};

export type WorkspaceInfo = {
  id: string;
  slug: string;
  name: string;
  iconFileId: string | null;
  guildIcon?: string | null;
  startWeekOn: 0 | 1;
  /** Whether this workspace has the editor spell check on. Absent means on. */
  spellcheck?: boolean;
  /** Whether Easel Chat is on in this workspace. Absent means on. */
  chat?: boolean;
};

type WorkspaceContextValue = {
  user: CurrentUser;
  workspace: WorkspaceInfo;
  setWorkspace: (w: WorkspaceInfo | ((prev: WorkspaceInfo) => WorkspaceInfo)) => void;
  unreadCount: number;
  setUnreadCount: (n: number) => void;
};

export type PresenceUser = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
  pageId: string | null;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const NO_PRESENCE: PresenceUser[] = [];

const PresenceContext = createContext<PresenceUser[]>(NO_PRESENCE);

export const usePresence = () => useContext(PresenceContext);

function samePresence(a: PresenceUser[], b: PresenceUser[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.userId !== y.userId ||
      x.pageId !== y.pageId ||
      x.name !== y.name ||
      x.avatarUrl !== y.avatarUrl ||
      x.color !== y.color
    )
      return false;
  }
  return true;
}

export const useWorkspace = () => {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return value;
};

/** The workspace, or null where there is none, such as a published page's read-only editor. */
export const useOptionalWorkspace = () => useContext(WorkspaceContext);

/**
 * What the user picked. "amoled" is the dark theme on true black; "christmas" is the seasonal
 * theme (only offered until it ends); "custom:<id>" is a theme they made.
 */
export type Theme = "light" | "dark" | "amoled" | "system" | "christmas" | `custom:${string}`;
/** The light/dark family actually on screen (`data-theme`). */
export type ResolvedTheme = "light" | "dark" | "amoled";

/** Browser chrome colour (`<meta name="theme-color">`) for each resolved theme. */
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#ffffff",
  dark: "#191919",
  amoled: "#000000",
};
const CHRISTMAS_COLOR = "#10231a";

const THEME_KEY = "easel-theme";
const CUSTOM_KEY = "easel-custom-themes";
/** The painted tokens of the chosen custom theme, so the page script can apply them pre-paint. */
const VARS_KEY = "easel-theme-vars";

/** How a preference looks on screen. */
export type Look = {
  theme: ResolvedTheme;
  skin: "christmas" | "custom" | null;
  vars: Record<string, string> | null;
  color: string;
};

export function resolveLook(
  pref: Theme,
  customs: readonly CustomTheme[],
  now: number = Date.now(),
): Look {
  if (pref === "christmas" && christmasActive(now))
    return { theme: "dark", skin: "christmas", vars: null, color: CHRISTMAS_COLOR };
  if (pref.startsWith(CUSTOM_PREFIX)) {
    const t = customs.find((c) => c.id === pref.slice(CUSTOM_PREFIX.length));
    if (t)
      return {
        theme: t.base,
        skin: "custom",
        vars: customThemeVars(t),
        color: customThemeColor(t),
      };
  }
  const plain: ResolvedTheme =
    pref === "light" || pref === "dark" || pref === "amoled"
      ? pref
      : window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  return { theme: plain, skin: null, vars: null, color: THEME_COLORS[plain] };
}

/**
 * `theme` is the light/dark family the rest of the UI branches on, so AMOLED, Christmas and a
 * dark custom theme all report as "dark" (BlockNote, the version viewer and the dark-mode
 * toggles all want exactly that). `preference` is the exact choice, for the picker.
 */
const ThemeContext = createContext<{
  theme: "light" | "dark" | "system";
  preference: Theme;
  setTheme: (t: Theme) => void;
  customThemes: CustomTheme[];
  saveCustomTheme: (t: CustomTheme) => void;
  deleteCustomTheme: (id: string) => void;
  christmasAvailable: boolean;
}>({
  theme: "system",
  preference: "system",
  setTheme: () => {},
  customThemes: [],
  saveCustomTheme: () => {},
  deleteCustomTheme: () => {},
  christmasAvailable: false,
});

export const useTheme = () => useContext(ThemeContext);

export function resolveTheme(
  pref: Theme,
  customs: readonly CustomTheme[] = parseCustomThemes(readStorage(CUSTOM_KEY)),
): ResolvedTheme {
  return resolveLook(pref, customs).theme;
}

export function applyLook(look: Look): void {
  const root = document.documentElement;
  const skin = look.skin ?? "";
  // Every hover and colour transition would otherwise fire at once and smear the switch, so
  // transitions are off while the new colours commit and come back two frames later.
  const changed = root.dataset.theme !== look.theme || (root.dataset.skin ?? "") !== skin;
  const pause = changed ? document.createElement("style") : null;
  if (pause) {
    pause.textContent = "*,*::before,*::after{transition:none!important}";
    document.head.appendChild(pause);
  }
  for (const name of (root.dataset.themeVars ?? "").split(",").filter(Boolean))
    root.style.removeProperty(name);
  if (look.vars) {
    for (const [name, value] of Object.entries(look.vars)) root.style.setProperty(name, value);
    root.dataset.themeVars = Object.keys(look.vars).join(",");
  } else {
    delete root.dataset.themeVars;
  }
  root.dataset.theme = look.theme;
  if (look.skin) root.dataset.skin = look.skin;
  else delete root.dataset.skin;
  root.style.colorScheme = look.theme === "light" ? "light" : "dark";
  // The static viewport tags follow the OS; an explicit choice has to win over them.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))
    meta.content = look.color;
  if (!pause) return;
  void root.offsetHeight;
  requestAnimationFrame(() => requestAnimationFrame(() => pause.remove()));
}

export function applyTheme(theme: Theme, customs: readonly CustomTheme[] = readCustoms()): void {
  applyLook(resolveLook(theme, customs));
}

const readCustoms = (): CustomTheme[] => parseCustomThemes(readStorage(CUSTOM_KEY));

const readTheme = (): Theme => {
  const stored = readStorage(THEME_KEY);
  if (stored === "light" || stored === "dark" || stored === "amoled") return stored;
  if (stored === "christmas" && christmasActive()) return stored;
  if (
    stored?.startsWith(CUSTOM_PREFIX) &&
    readCustoms().some((c) => `${CUSTOM_PREFIX}${c.id}` === stored)
  )
    return stored as Theme;
  return "system";
};

/** Remembers the look so the page script can paint it before React loads. */
function persistLook(pref: Theme, customs: readonly CustomTheme[]) {
  writeStorage(THEME_KEY, pref);
  const look = resolveLook(pref, customs);
  if (look.skin === "custom" && look.vars)
    writeStorage(
      VARS_KEY,
      JSON.stringify({ base: look.theme, color: look.color, vars: look.vars }),
    );
  else removeStorage(VARS_KEY);
}

/** The light/dark family a preference belongs to, for code that only knows light and dark. */
function family(pref: Theme, customs: readonly CustomTheme[]): "light" | "dark" | "system" {
  if (pref === "light" || pref === "system") return pref;
  if (pref.startsWith(CUSTOM_PREFIX))
    return customs.find((c) => `${CUSTOM_PREFIX}${c.id}` === pref)?.base ?? "system";
  return "dark";
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("system");
  const [customThemes, setCustomThemes] = useState<CustomTheme[]>([]);
  const [christmasAvailable, setChristmasAvailable] = useState(false);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const customsRef = useRef(customThemes);
  customsRef.current = customThemes;

  useEffect(() => {
    const sync = () => {
      const customs = readCustoms();
      const stored = readTheme();
      setCustomThemes(customs);
      setThemeState(stored);
      setChristmasAvailable(christmasActive());
      // A theme that ended (Christmas) or was deleted in another tab falls back for good.
      if (stored !== readStorage(THEME_KEY) && readStorage(THEME_KEY) !== null)
        persistLook(stored, customs);
      applyTheme(stored, customs);
    };
    sync();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => {
      if (themeRef.current === "system") applyTheme("system", customsRef.current);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_KEY || e.key === CUSTOM_KEY) sync();
    };
    media.addEventListener("change", listener);
    window.addEventListener("storage", onStorage);
    // The seasonal theme ends while a tab is open: check again when it comes back to the front.
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      media.removeEventListener("change", listener);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const setTheme = useCallback((next: Theme) => {
    // Counts toward the Christmas-theme experiment; best effort, never blocks the switch.
    if (next === "christmas" && themeRef.current !== "christmas")
      void api("/api/me/theme-event", { method: "POST", json: { theme: "christmas" } }).catch(
        () => {},
      );
    setThemeState(next);
    persistLook(next, customsRef.current);
    applyTheme(next, customsRef.current);
  }, []);

  const saveCustomTheme = useCallback((t: CustomTheme) => {
    const list = customsRef.current;
    const next = list.some((c) => c.id === t.id)
      ? list.map((c) => (c.id === t.id ? t : c))
      : [...list, t].slice(0, MAX_CUSTOM_THEMES);
    setCustomThemes(next);
    customsRef.current = next;
    writeStorage(CUSTOM_KEY, JSON.stringify(next));
    // Editing the theme that is on screen repaints it straight away.
    const active = themeRef.current;
    if (active === `${CUSTOM_PREFIX}${t.id}`) {
      persistLook(active, next);
      applyTheme(active, next);
    }
  }, []);

  const deleteCustomTheme = useCallback((id: string) => {
    const next = customsRef.current.filter((c) => c.id !== id);
    setCustomThemes(next);
    customsRef.current = next;
    writeStorage(CUSTOM_KEY, JSON.stringify(next));
    if (themeRef.current === `${CUSTOM_PREFIX}${id}`) {
      setThemeState("system");
      persistLook("system", next);
      applyTheme("system", next);
    }
  }, []);

  const value = useMemo(
    () => ({
      theme: family(theme, customThemes),
      preference: theme,
      setTheme,
      customThemes,
      saveCustomTheme,
      deleteCustomTheme,
      christmasAvailable,
    }),
    [theme, setTheme, customThemes, saveCustomTheme, deleteCustomTheme, christmasAvailable],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function WorkspaceProvider({
  user: serverUser,
  workspace,
  format,
  formatPrefs,
  initialUnread,
  children,
}: {
  user: CurrentUser;
  workspace: WorkspaceInfo;
  /** The viewer's date and time conventions, resolved by the server (see format-provider). */
  format?: ResolvedFormat;
  formatPrefs?: FormatPrefs;
  initialUnread: number;
  children: React.ReactNode;
}) {
  const user = useMemo(
    () => serverUser,
    [
      serverUser.id,
      serverUser.name,
      serverUser.username,
      serverUser.avatarUrl,
      serverUser.email,
      serverUser.role,
      serverUser.color,
    ],
  );
  const [presence, setPresence] = useState<PresenceUser[]>(NO_PRESENCE);
  const [unreadCount, setUnreadCount] = useState(initialUnread);
  const [workspaceState, setWorkspace] = useState<WorkspaceInfo>(workspace);
  const socketRef = useRef<WebSocket | null>(null);
  const announcedRef = useRef<string | null>(null);
  const connIdRef = useRef<string | null>(null);
  const workspaceIdRef = useRef(workspace.id);
  workspaceIdRef.current = workspace.id;
  if (typeof window !== "undefined") setApiWorkspace(workspace.id);

  // The Christmas theme notice: the server decides (an experiment) and adds it to the Inbox; this
  // asks once a day while the theme runs, and counts the new notice in the badge straight away.
  useEffect(() => {
    if (!christmasActive()) return;
    const day = new Date().toISOString().slice(0, 10);
    const key = `easel-theme-promo:${serverUser.id}`;
    if (readStorage(key) === day) return;
    api<{ announced: boolean }>("/api/me/theme-promo", { method: "POST" })
      .then((res) => {
        writeStorage(key, day);
        if (res?.announced) setUnreadCount((n) => n + 1);
      })
      .catch(() => {});
  }, [serverUser.id]);

  useLayoutEffect(() => {
    setApiWorkspace(workspace.id);
    document.cookie = `easel_ws=${workspace.id}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
  }, [workspace.id]);

  // A switch to this workspace (workspace-switch.ts) has landed.
  useEffect(() => workspaceShown(workspace.slug), [workspace.slug]);

  useEffect(() => {
    setWorkspace(workspace);
  }, [
    workspace.id,
    workspace.name,
    workspace.iconFileId,
    workspace.guildIcon,
    workspace.startWeekOn,
  ]);

  // The page is recorded by the server, which checks this person can open it; a page id sent
  // over the presence socket itself is ignored.
  const announce = (pageId: string | null, retries = 2) => {
    const connId = connIdRef.current;
    if (!connId || socketRef.current?.readyState !== WebSocket.OPEN) return;
    announcedRef.current = pageId;
    fetch("/api/presence/navigate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ws: workspaceIdRef.current, connId, pageId }),
    })
      .then((res) => (res.ok ? (res.json() as Promise<{ pageId?: string | null }>) : null))
      .then((res) => {
        // Refused (access only just arrived, and a permission answer was cached): try again soon.
        if (pageId && res && res.pageId !== pageId && retries > 0)
          setTimeout(() => {
            if (announcedRef.current === pageId && currentPageId() === pageId)
              announce(pageId, retries - 1);
          }, 8000);
      })
      .catch(() => {
        if (announcedRef.current === pageId) announcedRef.current = null;
      });
  };

  useEffect(() => {
    if (user.role === "guest") return;
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout>;
    const pagesSignal = createPagesSignalHandler();
    let hasConnected = false;
    let coldFailures = 0;

    const connect = () => {
      if (closed) return;
      // Sockets don't get through on this network (src/lib/ws-health.ts): no live presence,
      // and the sidebar is refreshed whenever the tab comes back into view instead.
      if (wsBlocked()) return;
      let opened = false;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(
        `${protocol}//${location.host}/ws/presence?ws=${encodeURIComponent(workspace.id)}`,
      );
      socketRef.current = socket;
      socket.onopen = () => {
        opened = true;
        coldFailures = 0;
        retry = 0;
        // Anything that changed while the socket was down is only caught by looking again.
        if (hasConnected) pagesSignal.handle({ type: "pages", all: true });
        hasConnected = true;
        // The page is announced once the object says hello with this socket's id.
        connIdRef.current = null;
        announcedRef.current = null;
      };
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string);
          if (data.type === "presence") {
            const next: PresenceUser[] = Array.isArray(data.users) ? data.users : NO_PRESENCE;
            setPresence((prev) => (samePresence(prev, next) ? prev : next));
          } else if (data.type === "hello" && typeof data.connId === "string") {
            connIdRef.current = data.connId;
            const page = currentPageId();
            if (page) announce(page);
          } else if (data.type === "pages") pagesSignal.handle(data);
        } catch {}
      };
      socket.onclose = () => {
        if (closed) return;
        if (!opened && ++coldFailures === 2)
          void probeWebSocket().then((ok) => {
            if (!ok) markWsBlocked();
          });
        retry++;
        timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** retry));
      };
    };

    connect();
    // A bare "ping" is matched by the presence object's auto-responder, so keeping
    // the connection alive never wakes the Durable Object.
    const heartbeat = setInterval(() => {
      socketRef.current?.readyState === WebSocket.OPEN && socketRef.current.send("ping");
    }, 30000);

    const offHealth = onWsHealth((blocked) => {
      const state = socketRef.current?.readyState;
      if (blocked || state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;
      clearTimeout(timer);
      retry = 0;
      connect();
    });
    const onVisible = () => {
      if (document.visibilityState === "visible" && wsBlocked())
        pagesSignal.handle({ type: "pages", all: true });
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(heartbeat);
      offHealth();
      document.removeEventListener("visibilitychange", onVisible);
      pagesSignal.dispose();
      socketRef.current?.close();
    };
  }, [workspace.id, user.role]);

  // Each announcement wakes the workspace's presence Durable Object (and fans out to
  // every socket), so skip ones that do not change the page (switching a database's
  // view, /:pageId/v/:viewId) and only announce where a burst of navigation settles.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const pageId = currentPageId();
        if (pageId === announcedRef.current) return;
        announce(pageId);
      }, PRESENCE_NAVIGATE_DEBOUNCE_MS);
    };
    window.addEventListener("easel:navigate", send);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("easel:navigate", send);
    };
  }, []);

  const value = useMemo(
    () => ({
      user,
      workspace: workspaceState,
      setWorkspace,
      unreadCount,
      setUnreadCount,
    }),
    [user, workspaceState, unreadCount],
  );

  const inner = <PresenceContext.Provider value={presence}>{children}</PresenceContext.Provider>;
  return (
    <WorkspaceContext.Provider value={value}>
      {format ? (
        <FormatProvider
          format={format}
          prefs={formatPrefs ?? {}}
          weekStartFallback={workspace.startWeekOn}
          onWeekStart={(startWeekOn) =>
            setWorkspace((prev) =>
              prev.startWeekOn === startWeekOn ? prev : { ...prev, startWeekOn },
            )
          }
        >
          {inner}
        </FormatProvider>
      ) : (
        inner
      )}
    </WorkspaceContext.Provider>
  );
}

const PRESENCE_NAVIGATE_DEBOUNCE_MS = 1500;

function currentPageId(): string | null {
  // The no-access screen marks <html>: someone who can't open a page is never shown as on it.
  if (document.documentElement.hasAttribute("data-no-access")) return null;
  // An Easel Chat room counts as a place too (`chat:<roomId>`): it is how a room's readers see
  // each other, and so whether its Durable Object is worth waking (src/ui/chat/realtime.ts).
  const chat = /^\/w\/[^/]+\/chat\/([0-9A-HJKMNP-TV-Z]{26})(?:\/|$)/.exec(location.pathname);
  if (chat) return `chat:${chat[1]}`;
  const match = /^\/([0-9A-HJKMNP-TV-Z]{26})/.exec(location.pathname);
  return match?.[1] ?? null;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider>
        <ToastProvider>
          <ConfirmProvider>{children}</ConfirmProvider>
        </ToastProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
