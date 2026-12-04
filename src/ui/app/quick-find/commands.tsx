"use client";

import { workspacePath } from "@/lib/paths";
import {
  Bell,
  Building2,
  Calendar,
  Clock,
  Database,
  Hash,
  Home,
  Keyboard,
  LayoutTemplate,
  Mail,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Table2,
  Trash2,
  UserPlus,
} from "@/ui/icons";
import type { ReactNode } from "react";

export type QuickCommand = {
  id: string;
  title: string;
  /** Other words it is found by: "dark" finds the theme switch, "preferences" settings. */
  keywords: string[];
  icon: ReactNode;
  /** Shown on the right, e.g. "mod+shift+l". */
  shortcut?: string;
  /** A quiet note after the title, e.g. "3 waiting". */
  badge?: string;
  run: () => void;
};

/**
 * The commands quick find offers: listed under recent pages, found by any of their words while
 * searching, and the whole list after `>`. Every one is something the app already does
 * elsewhere; this only gives it a name to type.
 */
export function buildCommands({
  slug,
  isDark,
  isMobile,
  go,
  close,
  setTheme,
  createPage,
  createDatabase,
  openShortcuts,
  admin,
  requestWorkspace,
  chat,
}: {
  slug: string;
  isDark: boolean;
  isMobile: boolean;
  go: (path: string) => void;
  close: () => void;
  setTheme: (theme: "light" | "dark") => void;
  createPage: () => void;
  createDatabase: () => void;
  openShortcuts: () => void;
  /** Platform admins only, with how many workspace requests wait for review. */
  admin: { pending: number | null } | null;
  /** Where people can ask for a workspace of their own. */
  requestWorkspace: (() => void) | null;
  /** Easel Chat, for members (guests don't have it). */
  chat: { open: (dialog: "channel" | "message" | "browse") => void; mentions: number } | null;
}): QuickCommand[] {
  const commands: QuickCommand[] = [
    {
      id: "new-page",
      title: "New page",
      keywords: ["create", "add", "page", "document", "note", "write"],
      icon: <Plus size={15} />,
      run: createPage,
    },
    {
      id: "new-database",
      title: "New database",
      keywords: ["create", "add", "table", "database", "tracker"],
      icon: <Database size={15} />,
      run: createDatabase,
    },
    {
      id: "theme",
      title: isDark ? "Switch to light mode" : "Switch to dark mode",
      keywords: ["theme", "appearance", "dark", "light", "night", "colour", "color"],
      icon: isDark ? <Sun size={15} /> : <Moon size={15} />,
      shortcut: "mod+shift+l",
      run: () => {
        setTheme(isDark ? "light" : "dark");
        close();
      },
    },
    {
      id: "home",
      title: "Go to Home",
      keywords: ["home", "start", "dashboard"],
      icon: <Home size={15} />,
      run: () => go(workspacePath(slug)),
    },
    {
      id: "inbox",
      title: "Go to Inbox",
      keywords: ["inbox", "notifications", "mentions"],
      icon: <Bell size={15} />,
      run: () => go(workspacePath(slug, "inbox")),
    },
    {
      id: "updates",
      title: "All updates",
      keywords: ["updates", "activity", "changes", "recent", "edits"],
      icon: <Clock size={15} />,
      run: () => go(workspacePath(slug, "updates")),
    },
    {
      id: "calendar",
      title: "Go to Calendar",
      keywords: ["calendar", "dates", "schedule", "upcoming"],
      icon: <Calendar size={15} />,
      run: () => go(workspacePath(slug, "calendar")),
    },
    {
      id: "mail",
      title: "Go to Mail",
      keywords: ["mail", "email", "gmail", "inbox", "compose", "messages"],
      icon: <Mail size={15} />,
      run: () => go("/mail"),
    },
    ...(chat
      ? [
          {
            id: "chat",
            title: "Go to Easel Chat",
            keywords: ["chat", "channels", "messages", "dm", "slack", "discord", "talk"],
            icon: <MessageSquare size={15} />,
            badge: chat.mentions
              ? `${chat.mentions} mention${chat.mentions === 1 ? "" : "s"}`
              : undefined,
            run: () => go(workspacePath(slug, "chat")),
          },
          {
            id: "chat-new-message",
            title: "New message",
            keywords: ["dm", "direct message", "group", "chat", "message someone", "talk"],
            icon: <MessageSquarePlus size={15} />,
            run: () => {
              close();
              setTimeout(() => chat.open("message"), 0);
            },
          },
          {
            id: "chat-new-channel",
            title: "New channel",
            keywords: ["create", "channel", "chat", "room", "#"],
            icon: <Plus size={15} />,
            run: () => {
              close();
              setTimeout(() => chat.open("channel"), 0);
            },
          },
          {
            id: "chat-search",
            title: "Search Easel Chat",
            keywords: ["search", "find", "messages", "chat", "channels", "history"],
            icon: <Search size={15} />,
            run: () => go(workspacePath(slug, "chat/search")),
          },
          {
            id: "chat-browse",
            title: "Browse channels",
            keywords: ["channels", "join", "chat", "discover", "#"],
            icon: <Hash size={15} />,
            run: () => {
              close();
              setTimeout(() => chat.open("browse"), 0);
            },
          },
        ]
      : []),
    {
      id: "bases",
      title: "All bases",
      keywords: ["bases", "tables", "data"],
      icon: <Table2 size={15} />,
      run: () => go(workspacePath(slug, "bases")),
    },
    {
      id: "templates",
      title: "Browse templates",
      keywords: ["templates", "gallery", "start from"],
      icon: <LayoutTemplate size={15} />,
      run: () => go(workspacePath(slug, "templates")),
    },
    {
      id: "settings",
      title: "Settings",
      keywords: ["settings", "preferences", "options", "account", "workspace", "profile"],
      icon: <Settings size={15} />,
      run: () => go(workspacePath(slug, "settings")),
    },
    {
      id: "members",
      title: "Members and invites",
      keywords: ["invite", "members", "people", "team", "users", "add people"],
      icon: <UserPlus size={15} />,
      run: () => go(workspacePath(slug, "settings/members")),
    },
    {
      id: "trash",
      title: "Go to Trash",
      keywords: ["trash", "deleted", "restore", "bin", "recycle"],
      icon: <Trash2 size={15} />,
      run: () => go(workspacePath(slug, "trash")),
    },
    {
      id: "search-page",
      title: "Open the search page",
      keywords: ["search", "find", "full search", "advanced"],
      icon: <Search size={15} />,
      run: () => go(workspacePath(slug, "search")),
    },
  ];
  if (requestWorkspace)
    commands.push({
      id: "request-workspace",
      title: "Request a workspace",
      keywords: ["workspace", "new workspace", "create workspace", "request", "apply"],
      icon: <Building2 size={15} />,
      run: requestWorkspace,
    });
  if (admin)
    commands.push({
      id: "admin",
      title: "Admin console",
      keywords: ["admin", "platform", "requests", "review", "workspaces", "users"],
      icon: <ShieldCheck size={15} />,
      badge: admin.pending ? `${admin.pending} waiting` : undefined,
      run: () => go("/admin"),
    });
  if (!isMobile)
    commands.push({
      id: "shortcuts",
      title: "Keyboard shortcuts",
      keywords: ["keyboard", "shortcuts", "keys", "hotkeys", "help"],
      icon: <Keyboard size={15} />,
      shortcut: "mod+/",
      run: openShortcuts,
    });
  return commands;
}
