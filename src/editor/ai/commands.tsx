import { AiMark } from "@/ui/ai";
import {
  Activity,
  AlignLeft,
  CalendarDays,
  CheckCheck,
  ChevronsDownUp,
  CircleHelp,
  Columns2,
  Globe,
  ImagePlus,
  List,
  ListChecks,
  ListOrdered,
  ListTree,
  type LucideIcon,
  Mail,
  Maximize2,
  MessageSquare,
  MessageSquareText,
  Newspaper,
  PenLine,
  ScrollText,
  Table2,
  Target,
  Type,
  Users,
  Wand2,
  Zap,
} from "@/ui/icons";
import type { ReactNode } from "react";
import {
  FORMATS,
  FORMAT_LABELS,
  type Format,
  LANGUAGES,
  type Language,
  SHAPES,
  SHAPE_LABELS,
  type Shape,
  TONES,
  TONE_LABELS,
  type Tone,
} from "./actions";
import type { RunSpec } from "./controller";

/**
 * The rows of the AI menu. A row runs a writing action, opens a submenu (tone, language),
 * fills the prompt with a lead-in for a draft shape, or does something else entirely (opens
 * Easel Agent, starts an image).
 */

export type Command = {
  key: string;
  label: string;
  group: string;
  icon: ReactNode;
  aliases?: string[];
  /** Runs at once. */
  run?: RunSpec;
  /** Opens a submenu. */
  submenu?: "tone" | "translate" | "reformat";
  /** Fills the prompt and waits for the rest ("Write a blog post about "). */
  lead?: { text: string; shape: Shape };
  /** Anything that is not a writing action. */
  special?: "agent" | "image" | "aiBlock";
};

const i = (Icon: LucideIcon) => <Icon size={16} />;

export type MenuContext = {
  /** There is text before the caret to continue from. */
  canContinue: boolean;
  /** The page has text to summarise. */
  pageHasText: boolean;
  agent: boolean;
  images: boolean;
  blocks: boolean;
};

export function selectionCommands(context: Pick<MenuContext, "agent">): Command[] {
  const edit = "Edit selection";
  const understand = "Understand";
  const list: Command[] = [
    {
      key: "improve",
      label: "Improve writing",
      group: edit,
      icon: i(Wand2),
      aliases: ["better", "rewrite", "polish", "clearer"],
      run: { action: "improve" },
    },
    {
      key: "fix",
      label: "Fix spelling and grammar",
      group: edit,
      icon: i(CheckCheck),
      aliases: ["typos", "proofread", "correct", "grammar", "spelling"],
      run: { action: "fix" },
    },
    {
      key: "shorter",
      label: "Make shorter",
      group: edit,
      icon: i(ChevronsDownUp),
      aliases: ["shorten", "concise", "trim", "condense"],
      run: { action: "shorter" },
    },
    {
      key: "longer",
      label: "Make longer",
      group: edit,
      icon: i(Maximize2),
      aliases: ["expand", "elaborate", "lengthen"],
      run: { action: "longer" },
    },
    {
      key: "simplify",
      label: "Simplify language",
      group: edit,
      icon: i(Type),
      aliases: ["plain", "easier", "simple"],
      run: { action: "simplify" },
    },
    {
      key: "tone",
      label: "Change tone",
      group: edit,
      icon: i(MessageSquare),
      aliases: ["voice", "style", ...TONES],
      submenu: "tone",
    },
    {
      key: "translate",
      label: "Translate",
      group: edit,
      icon: i(Globe),
      aliases: ["language", ...LANGUAGES.map((l) => l.toLowerCase())],
      submenu: "translate",
    },
    {
      key: "reformat",
      label: "Reformat",
      group: edit,
      icon: i(Table2),
      aliases: [
        "format",
        "convert",
        "turn into",
        "table",
        "list",
        "bullets",
        "numbered",
        "checklist",
        "to-do",
        "paragraphs",
      ],
      submenu: "reformat",
    },
    {
      key: "explain",
      label: "Explain this",
      group: understand,
      icon: i(CircleHelp),
      aliases: ["what does this mean", "meaning", "define"],
      run: { action: "explain" },
    },
    {
      key: "summarize",
      label: "Summarise",
      group: understand,
      icon: i(ScrollText),
      aliases: ["summary", "summarize", "tldr", "recap"],
      run: { action: "summarize" },
    },
    {
      key: "action_items",
      label: "Find action items",
      group: understand,
      icon: i(ListChecks),
      aliases: ["todo", "tasks", "next steps", "to-do"],
      run: { action: "action_items" },
    },
  ];
  if (context.agent)
    list.push({
      key: "agent",
      label: "Ask Easel Agent about this",
      group: "Easel Agent",
      icon: i(MessageSquareText),
      aliases: ["chat", "question", "agent"],
      special: "agent",
    });
  return list;
}

const SHAPE_ICONS: Record<Shape, LucideIcon> = {
  brainstorm: Zap,
  outline: ListTree,
  blog: Newspaper,
  agenda: CalendarDays,
  pros_cons: Columns2,
  email: Mail,
  meeting_notes: Users,
  project_brief: Target,
  status_update: Activity,
};

export function caretCommands(context: MenuContext): Command[] {
  const list: Command[] = [];
  if (context.canContinue)
    list.push({
      key: "continue",
      label: "Continue writing",
      group: "Write",
      icon: i(PenLine),
      aliases: ["more", "keep going", "next"],
      run: { action: "continue" },
    });
  for (const shape of SHAPES)
    list.push({
      key: `shape-${shape}`,
      label: SHAPE_LABELS[shape].label,
      group: "Draft",
      icon: i(SHAPE_ICONS[shape]),
      aliases: ["draft", "write", shape.replace("_", " ")],
      lead: { text: SHAPE_LABELS[shape].lead, shape },
    });
  if (context.pageHasText) {
    list.push({
      key: "summarize_page",
      label: "Summarise this page",
      group: "From this page",
      icon: i(ScrollText),
      aliases: ["summary", "summarize", "tldr", "recap"],
      run: { action: "summarize_page" },
    });
    list.push({
      key: "action_items_page",
      label: "Find action items",
      group: "From this page",
      icon: i(ListChecks),
      aliases: ["todo", "tasks", "next steps", "to-do"],
      run: { action: "action_items_page" },
    });
  }
  if (context.images)
    list.push({
      key: "image",
      label: "Create an image",
      group: "Insert",
      icon: i(ImagePlus),
      aliases: ["picture", "illustration", "photo", "generate image"],
      special: "image",
    });
  if (context.blocks)
    list.push({
      key: "aiBlock",
      label: "AI block",
      group: "Insert",
      icon: <AiMark size={16} tone="current" />,
      aliases: ["refresh", "live", "prompt block"],
      special: "aiBlock",
    });
  return list;
}

export function toneCommands(): Command[] {
  return TONES.map((tone: Tone) => ({
    key: `tone-${tone}`,
    label: TONE_LABELS[tone],
    group: "Change tone",
    icon: i(MessageSquare),
    run: { action: "tone", tone },
  }));
}

const FORMAT_ICONS: Record<Format, LucideIcon> = {
  table: Table2,
  bullets: List,
  numbered: ListOrdered,
  checklist: ListChecks,
  paragraphs: AlignLeft,
};

export function reformatCommands(): Command[] {
  return FORMATS.map((format) => ({
    key: `format-${format}`,
    label: FORMAT_LABELS[format],
    group: "Reformat",
    icon: i(FORMAT_ICONS[format]),
    run: { action: "reformat" as const, format },
  }));
}

/** Languages, with the person's own browser languages first. */
export function languageCommands(preferred: readonly string[] = []): Command[] {
  const rank = (language: Language) => {
    const index = preferred.findIndex((p) => language.toLowerCase().startsWith(p.toLowerCase()));
    return index === -1 ? 99 : index;
  };
  return [...LANGUAGES]
    .map((language, index) => ({ language, index }))
    .sort((a, b) => rank(a.language) - rank(b.language) || a.index - b.index)
    .map(({ language }) => ({
      key: `lang-${language}`,
      label: language,
      group: "Translate to",
      icon: i(Globe),
      run: { action: "translate" as const, language },
    }));
}

/** Browser languages as English names ("de-CH" → "German"), for putting them first. */
export function browserLanguages(): string[] {
  if (typeof navigator === "undefined") return [];
  const names: string[] = [];
  try {
    const display = new Intl.DisplayNames(["en"], { type: "language" });
    for (const tag of navigator.languages ?? [navigator.language]) {
      const name = display.of(tag.split("-")[0] ?? tag);
      if (name && !names.includes(name) && name !== "English") names.push(name);
    }
  } catch {}
  return names;
}

function score(command: Command, query: string): number {
  const label = command.label.toLowerCase();
  if (label === query) return 100;
  if (label.startsWith(query)) return 80;
  if (label.split(/\s+/).some((word) => word.startsWith(query))) return 60;
  const aliases = (command.aliases ?? []).map((a) => a.toLowerCase());
  if (aliases.some((alias) => alias.startsWith(query))) return 40;
  if (label.includes(query)) return 30;
  if (aliases.some((alias) => alias.includes(query))) return 20;
  return 0;
}

export function filterCommands(commands: Command[], query: string): Command[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  return commands
    .map((command, index) => ({ command, index, score: score(command, q) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.command);
}
