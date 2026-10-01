"use client";

import { cn } from "@/lib/cn";
import { readStorage, writeStorage } from "@/lib/storage";
import {
  AlignLeft,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  Calendar,
  ChevronDownCircle,
  CircleDashed,
  ClipboardList,
  Clock,
  Columns3,
  Combine,
  Fingerprint,
  GanttChart,
  Hash,
  History,
  type IconNode,
  LayoutGrid,
  Link,
  List,
  Icon as LucideIcon,
  type LucideIcon as LucideIconComponent,
  type LucideProps,
  Mail,
  Map as MapIcon,
  MapPin,
  MousePointerClick,
  Newspaper,
  Paperclip,
  Phone,
  Sigma,
  Square,
  SquareCheck,
  Table2,
  Type,
  User,
  UserCog,
  UserPlus,
} from "lucide-react";
import { useCallback, useEffect, useSyncExternalStore } from "react";

export type IconName = string;

const BUNDLED: Record<string, LucideIconComponent> = {
  AlignLeft,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  Calendar,
  ChevronDownCircle,
  CircleDashed,
  ClipboardList,
  Clock,
  Columns3,
  Combine,
  Fingerprint,
  GanttChart,
  Hash,
  History,
  LayoutGrid,
  Link,
  List,
  Mail,
  Map: MapIcon,
  MapPin,
  MousePointerClick,
  Newspaper,
  Paperclip,
  Phone,
  Sigma,
  Square,
  SquareCheck,
  Table2,
  Type,
  User,
  UserCog,
  UserPlus,
};

type Registry = {
  imports: Record<string, () => Promise<{ __iconNode: IconNode }>>;
  keys: Map<string, string>;
};

const STORAGE_KEY = "easel-icon-nodes";
const CACHE_LIMIT = 120;

const toPascal = (kebab: string) =>
  kebab
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

const squash = (name: string) => name.replace(/[^a-z0-9]/gi, "").toLowerCase();

const canonical = (name: string) => {
  const bare = /^Lucide[A-Z0-9]/.test(name) ? name.slice(6) : name;
  return bare.length > 4 && bare.endsWith("Icon") ? bare.slice(0, -4) : bare;
};

let registry: Promise<Registry> | null = null;

function loadRegistry() {
  if (registry) return registry;
  const pending = import("lucide-react/dynamic").then(({ dynamicIconImports }) => {
    const keys = new Map<string, string>();
    for (const key of Object.keys(dynamicIconImports)) {
      keys.set(key, key);
      const pascal = toPascal(key);
      if (!keys.has(pascal)) keys.set(pascal, key);
      const squashed = squash(key);
      if (!keys.has(squashed)) keys.set(squashed, key);
    }
    return { imports: dynamicIconImports as unknown as Registry["imports"], keys };
  });
  pending.catch(() => {
    if (registry === pending) registry = null;
  });
  registry = pending;
  return pending;
}

const resolve = (name: string, keys: Registry["keys"]) =>
  keys.get(name) ?? keys.get(canonical(name)) ?? keys.get(squash(canonical(name)));

const isIconNode = (value: unknown): value is IconNode =>
  Array.isArray(value) &&
  value.every(
    (part) =>
      Array.isArray(part) &&
      typeof part[0] === "string" &&
      typeof part[1] === "object" &&
      part[1] !== null,
  );

function readCache(): [string, IconNode][] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(readStorage(STORAGE_KEY) ?? "null");
    if (!parsed || typeof parsed !== "object") return [];
    return Object.entries(parsed).filter((entry): entry is [string, IconNode] =>
      isIconNode(entry[1]),
    );
  } catch {
    return [];
  }
}

const loaded = new Map<string, IconNode | null>(readCache());
const requested = new Set<string>();
const watchers = new Map<string, Set<() => void>>();

let persistTimer: ReturnType<typeof setTimeout> | null = null;

function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const entries = [...loaded]
      .filter((entry): entry is [string, IconNode] => entry[1] !== null)
      .slice(-CACHE_LIMIT);
    writeStorage(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  }, 1500);
}

function request(name: string) {
  if (loaded.has(name) || requested.has(name)) return;
  requested.add(name);
  loadRegistry()
    .then(async ({ imports, keys }) => {
      const key = resolve(name, keys);
      const node = key ? (await imports[key]!()).__iconNode : null;
      loaded.set(name, node);
      if (node) persist();
    })
    .catch(() => {})
    .finally(() => {
      requested.delete(name);
      for (const notify of watchers.get(name) ?? []) notify();
    });
}

export async function resolveIconKey(name: string) {
  const { keys } = await loadRegistry();
  return resolve(name, keys) ?? null;
}

let namesPromise: Promise<string[]> | null = null;

export function loadIconNames() {
  namesPromise ??= loadRegistry()
    .then(({ keys }) => [...keys.keys()].filter((key) => /^[A-Z]/.test(key)).sort())
    .catch((error) => {
      namesPromise = null;
      throw error;
    });
  return namesPromise;
}

type IconProps = { name: string; size?: number } & Omit<LucideProps, "size" | "ref">;

export function Icon({ name, size = 16, className, style, ...props }: IconProps) {
  const Bundled = BUNDLED[name] ?? BUNDLED[canonical(name)];
  if (Bundled)
    return (
      <Bundled
        size={size}
        strokeWidth={1.75}
        className={cn("shrink-0", className)}
        style={style}
        {...props}
      />
    );
  return <LazyIcon name={name} size={size} className={className} style={style} {...props} />;
}

function LazyIcon({ name, size = 16, className, style, ...props }: IconProps) {
  const subscribe = useCallback(
    (notify: () => void) => {
      const set = watchers.get(name) ?? new Set<() => void>();
      watchers.set(name, set);
      set.add(notify);
      return () => {
        set.delete(notify);
      };
    },
    [name],
  );
  const node = useSyncExternalStore(
    subscribe,
    () => loaded.get(name),
    () => undefined,
  );

  useEffect(() => {
    if (node === undefined) request(name);
  }, [name, node]);

  const classes = cn("shrink-0", className);
  if (node === undefined)
    return (
      <span
        aria-hidden
        className={cn("inline-block", classes)}
        style={{ width: size, height: size, ...style }}
      />
    );
  if (node === null)
    return <Square size={size} strokeWidth={1.75} className={classes} style={style} {...props} />;
  return (
    <LucideIcon
      iconNode={node}
      size={size}
      strokeWidth={1.75}
      className={classes}
      style={style}
      {...props}
    />
  );
}
