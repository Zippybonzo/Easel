"use client";

import { setApiWorkspace } from "@/lib/fetcher";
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
import { ToastProvider } from "../toast";
import { TooltipProvider } from "../tooltip";

export type CurrentUser = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  email: string | null;
  role: "owner" | "admin" | "member" | "guest";
  color: string;
};

export type WorkspaceInfo = {
  id: string;
  slug: string;
  name: string;
  iconFileId: string | null;
  guildIcon?: string | null;
  startWeekOn: 0 | 1;
};

type WorkspaceContextValue = {
  user: CurrentUser;
  workspace: WorkspaceInfo;
  setWorkspace: (w: WorkspaceInfo | ((prev: WorkspaceInfo) => WorkspaceInfo)) => void;
  presence: PresenceUser[];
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

export const useWorkspace = () => {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return value;
};

export type Theme = "light" | "dark" | "system";

const ThemeContext = createContext<{ theme: Theme; setTheme: (t: Theme) => void }>({
  theme: "system",
  setTheme: () => {},
});

export const useTheme = () => useContext(ThemeContext);

export function applyTheme(theme: Theme): void {
  const resolved =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("system");

  useEffect(() => {
    const stored = (localStorage.getItem("easel-theme") as Theme | null) ?? "system";
    setThemeState(stored);
    applyTheme(stored);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => {
      if ((localStorage.getItem("easel-theme") ?? "system") === "system") applyTheme("system");
    };
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    localStorage.setItem("easel-theme", next);
    applyTheme(next);
  }, []);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function WorkspaceProvider({
  user,
  workspace,
  initialUnread,
  children,
}: {
  user: CurrentUser;
  workspace: WorkspaceInfo;
  initialUnread: number;
  children: React.ReactNode;
}) {
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [unreadCount, setUnreadCount] = useState(initialUnread);
  const [workspaceState, setWorkspace] = useState<WorkspaceInfo>(workspace);
  const socketRef = useRef<WebSocket | null>(null);
  if (typeof window !== "undefined") setApiWorkspace(workspace.id);

  useLayoutEffect(() => {
    setApiWorkspace(workspace.id);
    document.cookie = `easel_ws=${workspace.id}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
  }, [workspace.id]);

  useEffect(() => {
    setWorkspace(workspace);
  }, [workspace.id, workspace.name, workspace.iconFileId, workspace.guildIcon]);

  useEffect(() => {
    if (user.role === "guest") return;
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout>;

    const connect = () => {
      if (closed) return;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(
        `${protocol}//${location.host}/ws/presence?ws=${encodeURIComponent(workspace.id)}`,
      );
      socketRef.current = socket;
      socket.onopen = () => {
        retry = 0;
        socket.send(JSON.stringify({ type: "navigate", pageId: currentPageId() }));
      };
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string);
          if (data.type === "presence") setPresence(data.users ?? []);
        } catch {}
      };
      socket.onclose = () => {
        if (closed) return;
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

    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(heartbeat);
      socketRef.current?.close();
    };
  }, [workspace.id, user.role]);

  useEffect(() => {
    const send = () =>
      socketRef.current?.readyState === WebSocket.OPEN &&
      socketRef.current.send(JSON.stringify({ type: "navigate", pageId: currentPageId() }));
    window.addEventListener("easel:navigate", send);
    return () => window.removeEventListener("easel:navigate", send);
  }, []);

  const value = useMemo(
    () => ({
      user,
      workspace: workspaceState,
      setWorkspace,
      presence,
      unreadCount,
      setUnreadCount,
    }),
    [user, workspaceState, presence, unreadCount],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

function currentPageId(): string | null {
  const match = /^\/([0-9A-HJKMNP-TV-Z]{26})/.exec(location.pathname);
  return match?.[1] ?? null;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider>
        <ToastProvider>{children}</ToastProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
