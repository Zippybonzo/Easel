"use client";

import { cn } from "@/lib/cn";
import { readStorage, writeStorage } from "@/lib/storage";
import { type IconNode, Icon as LucideIcon, type LucideProps, Square } from "lucide-react";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { EaselLogo } from "./easel-logo";
import * as icons from "./icons";
import * as custom from "./icons/custom";
import { type IconComponent, createIcon as icon } from "./icons/glyph";
import * as ph from "./icons/phosphor";

export type IconName = string;

/*
 * Glyphs for the app's own `<Icon name>` uses: view layouts ("view.*") and property types
 * ("prop.*"), named so they can never collide with an icon someone picked for a page. Any
 * other name is a stored `{ type: "lucide", name }` choice and loads from Lucide as before.
 */
const UI: Record<string, IconComponent> = {
  "view.table": icon("view.table", ph.Table_fill),
  "view.board": icon("view.board", ph.Kanban_fill),
  "view.gallery": icon("view.gallery", ph.SquaresFour_fill),
  "view.list": icon("view.list", ph.ListBullets_bold, "bold"),
  "view.calendar": icon("view.calendar", custom.calendar),
  "view.timeline": icon("view.timeline", custom.timeline),
  "view.chart": icon("view.chart", ph.ChartBar_fill),
  "view.map": icon("view.map", ph.MapTrifold_fill),
  "view.feed": icon("view.feed", ph.Newspaper_fill),
  "view.form": icon("view.form", ph.ClipboardText_fill),
  "view.dashboard": icon("view.dashboard", ph.Layout_fill),
  "prop.title": icon("prop.title", ph.TextAa_bold, "bold"),
  "prop.text": icon("prop.text", ph.TextAlignLeft_bold, "bold"),
  "prop.number": icon("prop.number", ph.Hash_bold, "bold"),
  "prop.select": icon("prop.select", ph.CaretCircleDown_fill),
  "prop.multi_select": icon("prop.multi_select", ph.ListBullets_bold, "bold"),
  "prop.status": icon("prop.status", ph.Spinner_bold, "bold"),
  "prop.date": icon("prop.date", custom.calendar),
  "prop.person": icon("prop.person", ph.Users_fill),
  "prop.files": icon("prop.files", ph.Paperclip_bold, "bold"),
  "prop.checkbox": icon("prop.checkbox", ph.CheckSquare_fill),
  "prop.url": icon("prop.url", ph.Link_bold, "bold"),
  "prop.email": icon("prop.email", ph.At_bold, "bold"),
  "prop.phone": icon("prop.phone", ph.Phone_fill),
  "prop.formula": icon("prop.formula", ph.Sigma_bold, "bold"),
  "prop.relation": icon("prop.relation", ph.ArrowUpRight_bold, "bold"),
  "prop.rollup": icon("prop.rollup", ph.Stack_fill),
  "prop.created_time": icon("prop.created_time", ph.Clock_fill),
  "prop.last_edited_time": icon("prop.last_edited_time", ph.ClockCounterClockwise_bold, "bold"),
  "prop.created_by": icon("prop.created_by", ph.UserCirclePlus_fill),
  "prop.last_edited_by": icon("prop.last_edited_by", ph.UserCircleGear_fill),
  "prop.unique_id": icon("prop.unique_id", ph.IdentificationCard_fill),
  "prop.button": icon("prop.button", ph.CursorClick_fill),
  "prop.place": icon("prop.place", ph.MapPin_fill),
  "prop.verification": icon("prop.verification", ph.SealCheck_fill),
};

export const uiIconNames = Object.keys(UI);

/**
 * Icons of Easel's own that a person can pick, listed in the icon picker beside Lucide's and
 * stored the same way (`{ type: "lucide", name }`). Lucide has no icon by these names.
 */
export const EASEL_ICON = "Easel";
const OWN_ICONS = [EASEL_ICON];

/*
 * Lucide names the app itself chooses (template categories, feature chips, template view
 * icons) render from the UI set when asked with `glyph`. Line glyphs come from ./icons plus
 * the names below; "solid" prefers the filled glyphs Notion uses in view tabs.
 */
const LINE: Record<string, IconComponent> = {
  ...(Object.fromEntries(Object.entries(icons).filter(([name]) => /^[A-Z]/.test(name))) as Record<
    string,
    IconComponent
  >),
  Award: icon("Award", ph.Medal_regular, "line"),
  Banknote: icon("Banknote", ph.Money_regular, "line"),
  BookOpen: icon("BookOpen", ph.BookOpen_regular, "line"),
  Boxes: icon("Boxes", ph.Package_regular, "line"),
  Brain: icon("Brain", ph.Brain_regular, "line"),
  Briefcase: icon("Briefcase", ph.Briefcase_regular, "line"),
  Bug: icon("Bug", ph.Bug_regular, "line"),
  CalendarCheck: icon("CalendarCheck", ph.CalendarCheck_regular, "line"),
  CalendarClock: icon("CalendarClock", ph.CalendarDots_regular, "line"),
  CalendarRange: icon("CalendarRange", ph.CalendarDots_regular, "line"),
  ChartColumn: icon("ChartColumn", ph.ChartBar_regular, "line"),
  ChartPie: icon("ChartPie", ph.ChartPie_regular, "line"),
  ChefHat: icon("ChefHat", ph.ChefHat_regular, "line"),
  CircleArrowRight: icon("CircleArrowRight", ph.ArrowCircleRight_regular, "line"),
  CircleCheck: icon("CircleCheck", ph.CheckCircle_regular, "line"),
  Code: icon("Code", ph.Code_regular, "line"),
  Coins: icon("Coins", ph.Coins_regular, "line"),
  Contact: icon("Contact", ph.AddressBook_regular, "line"),
  CookingPot: icon("CookingPot", ph.CookingPot_regular, "line"),
  CreditCard: icon("CreditCard", ph.CreditCard_regular, "line"),
  Dumbbell: icon("Dumbbell", ph.Barbell_regular, "line"),
  Flag: icon("Flag", ph.Flag_regular, "line"),
  Flame: icon("Flame", ph.Flame_regular, "line"),
  Footprints: icon("Footprints", ph.Footprints_regular, "line"),
  Gauge: icon("Gauge", ph.Gauge_regular, "line"),
  GlassWater: icon("GlassWater", ph.PintGlass_regular, "line"),
  GraduationCap: icon("GraduationCap", ph.GraduationCap_regular, "line"),
  Heart: icon("Heart", ph.Heart_regular, "line"),
  HeartPulse: icon("HeartPulse", ph.Heartbeat_regular, "line"),
  House: icon("House", ph.House_regular, "line"),
  Library: icon("Library", ph.Books_regular, "line"),
  Lightbulb: icon("Lightbulb", ph.Lightbulb_regular, "line"),
  Linkedin: icon("Linkedin", ph.LinkedinLogo_regular, "line"),
  Luggage: icon("Luggage", ph.SuitcaseRolling_regular, "line"),
  Megaphone: icon("Megaphone", ph.Megaphone_regular, "line"),
  Mic: icon("Mic", ph.Microphone_regular, "line"),
  MonitorSmartphone: icon("MonitorSmartphone", ph.Devices_regular, "line"),
  NotebookPen: icon("NotebookPen", ph.NotePencil_regular, "line"),
  Package: icon("Package", ph.Package_regular, "line"),
  Percent: icon("Percent", ph.Percent_regular, "line"),
  Receipt: icon("Receipt", ph.Receipt_regular, "line"),
  Repeat: icon("Repeat", ph.Repeat_regular, "line"),
  Route: icon("Route", ph.Path_regular, "line"),
  Salad: icon("Salad", ph.BowlFood_regular, "line"),
  Scale: icon("Scale", ph.Scales_regular, "line"),
  School: icon("School", ph.Student_regular, "line"),
  Shapes: icon("Shapes", ph.Shapes_regular, "line"),
  Sparkles: icon("Sparkles", ph.Sparkle_regular, "line"),
  Tag: icon("Tag", ph.Tag_regular, "line"),
  Tags: icon("Tags", ph.Tag_regular, "line"),
  Target: icon("Target", ph.Target_regular, "line"),
  ThumbsUp: icon("ThumbsUp", ph.ThumbsUp_regular, "line"),
  Ticket: icon("Ticket", ph.Ticket_regular, "line"),
  Timer: icon("Timer", ph.Timer_regular, "line"),
  TrendingUp: icon("TrendingUp", ph.TrendUp_regular, "line"),
  Truck: icon("Truck", ph.Truck_regular, "line"),
  UserPen: icon("UserPen", ph.User_regular, "line"),
  Utensils: icon("Utensils", ph.ForkKnife_regular, "line"),
  Wallet: icon("Wallet", ph.Wallet_regular, "line"),
  Warehouse: icon("Warehouse", ph.Warehouse_regular, "line"),
};

const SOLID: Record<string, IconComponent> = {
  AlarmClock: icon("AlarmClock", ph.Alarm_fill),
  BookOpen: icon("BookOpen", ph.BookOpen_fill),
  Boxes: icon("Boxes", ph.Package_fill),
  Briefcase: icon("Briefcase", ph.Briefcase_fill),
  Bug: icon("Bug", ph.Bug_fill),
  Building2: icon("Building2", ph.Buildings_fill),
  Calendar: UI["view.calendar"]!,
  CalendarCheck: icon("CalendarCheck", ph.CalendarCheck_fill),
  CalendarClock: UI["view.calendar"]!,
  CalendarDays: UI["view.calendar"]!,
  CalendarRange: UI["view.calendar"]!,
  ChartColumn: UI["view.chart"]!,
  ChartPie: icon("ChartPie", ph.ChartPie_fill),
  ChefHat: icon("ChefHat", ph.ChefHat_fill),
  CircleArrowRight: icon("CircleArrowRight", ph.ArrowCircleRight_fill),
  Clock: UI["prop.created_time"]!,
  Contact: icon("Contact", ph.AddressBook_fill),
  Flame: icon("Flame", ph.Flame_fill),
  GanttChart: UI["view.timeline"]!,
  GraduationCap: icon("GraduationCap", ph.GraduationCap_fill),
  Heart: icon("Heart", ph.Heart_fill),
  History: UI["prop.last_edited_time"]!,
  Library: icon("Library", ph.Books_fill),
  List: UI["view.list"]!,
  Luggage: icon("Luggage", ph.SuitcaseRolling_fill),
  Megaphone: icon("Megaphone", ph.Megaphone_fill),
  Package: icon("Package", ph.Package_fill),
  Receipt: icon("Receipt", ph.Receipt_fill),
  Route: icon("Route", ph.Path_bold, "bold"),
  School: icon("School", ph.Student_fill),
  Shapes: icon("Shapes", ph.Shapes_fill),
  SquareKanban: UI["view.board"]!,
  Star: icon("Star", ph.Star_fill),
  Target: icon("Target", ph.Target_fill),
  Ticket: icon("Ticket", ph.Ticket_fill),
  Timer: icon("Timer", ph.Timer_fill),
  TrendingUp: icon("TrendingUp", ph.TrendUp_bold, "bold"),
  TriangleAlert: icon("TriangleAlert", ph.Warning_fill),
  Truck: icon("Truck", ph.Truck_fill),
  User: icon("User", ph.User_fill),
  Users: UI["prop.person"]!,
  Utensils: icon("Utensils", ph.ForkKnife_fill),
};

export type AppGlyph = "line" | "solid";

/** The UI-set glyph for a Lucide name the app chose, or undefined to load it from Lucide. */
export function appIcon(name: string, glyph: AppGlyph = "line"): IconComponent | undefined {
  if (UI[name]) return UI[name];
  const key = canonical(name);
  return (glyph === "solid" ? SOLID[key] : undefined) ?? LINE[key];
}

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
    .then(({ keys }) =>
      [...[...keys.keys()].filter((key) => /^[A-Z]/.test(key)), ...OWN_ICONS].sort(),
    )
    .catch((error) => {
      namesPromise = null;
      throw error;
    });
  return namesPromise;
}

type IconProps = { name: string; size?: number } & Omit<LucideProps, "size" | "ref">;

/**
 * `glyph` marks a Lucide name the app chose rather than one a person picked, so it can render
 * from the UI set (solid where Notion is). Without it, names other than view.* / prop.* load
 * from Lucide exactly as the icon picker showed them.
 */
export function Icon({
  name,
  size = 16,
  className,
  style,
  glyph,
  ...props
}: IconProps & { glyph?: AppGlyph }) {
  if (name === EASEL_ICON)
    return <EaselLogo size={size} className={className} style={style} tight />;
  const Bundled = glyph ? appIcon(name, glyph) : UI[name];
  if (Bundled)
    return <Bundled size={size} className={cn("shrink-0", className)} style={style} {...props} />;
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
  if (node === null) return <Square size={size} className={classes} style={style} {...props} />;
  return <LucideIcon iconNode={node} size={size} className={classes} style={style} {...props} />;
}
