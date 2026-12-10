"use client";

import { createPagesSignalHandler } from "@/collab/pages-signal";
import type { ResolvedFormat } from "@/lib/active-format";
import { setApiWorkspace } from "@/lib/fetcher";
import type { FormatPrefs } from "@/lib/personal-format";
import { readStorage, writeStorage } from "@/lib/storage";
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

/** What the user picked. "amoled" is the dark theme with true-black surfaces. */
export type Theme = "light" | "dark" | "amoled" | "system";
/** The theme actually on screen. */
export type ResolvedTheme = "light" | "dark" | "amoled";

/** Browser chrome colour (`<meta name="theme-color">`) for each resolved theme. */
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#ffffff",
  dark: "#191919",
  amoled: "#000000",
};

/**
 * `theme` is the light/dark family the rest of the UI branches on, so AMOLED reports as "dark"
 * (BlockNote, the version viewer and the dark-mode toggles all want exactly that). `preference`
 * is the exact choice, for the picker.
 */
const ThemeContext = createContext<{
  theme: "light" | "dark" | "system";
  preference: Theme;
  setTheme: (t: Theme) => void;
}>({
  theme: "system",
  preference: "system",
  setTheme: () => {},
});

export const useTheme = () => useContext(ThemeContext);

export function resolveTheme(theme: Theme): ResolvedTheme {
  if (theme !== "system") return theme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme: Theme): void {
  const resolved = resolveTheme(theme);
  const root = document.documentElement;
  // Every hover and colour transition would otherwise fire at once and smear the switch, so
  // transitions are off while the new colours commit and come back two frames later.
  const pause = root.dataset.theme === resolved ? null : document.createElement("style");
  if (pause) {
    pause.textContent = "*,*::before,*::after{transition:none!important}";
    document.head.appendChild(pause);
  }
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved === "light" ? "light" : "dark";
  // The static viewport tags follow the OS; an explicit choice has to win over them.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))
    meta.content = THEME_COLORS[resolved];
  if (!pause) return;
  void root.offsetHeight;
  requestAnimationFrame(() => requestAnimationFrame(() => pause.remove()));
}

const readTheme = (): Theme => {
  const stored = readStorage("easel-theme");
  return stored === "light" || stored === "dark" || stored === "amoled" ? stored : "system";
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("system");

  useEffect(() => {
    const stored = readTheme();
    setThemeState(stored);
    applyTheme(stored);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => {
      if (readTheme() === "system") applyTheme("system");
    };
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    writeStorage("easel-theme", next);
    applyTheme(next);
  }, []);

  const value = useMemo(
    () => ({ theme: theme === "amoled" ? ("dark" as const) : theme, preference: theme, setTheme }),
    [theme, setTheme],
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
