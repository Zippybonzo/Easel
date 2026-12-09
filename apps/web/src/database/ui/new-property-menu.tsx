"use client";

import { AUTOFILL_KIND_META, type AutofillConfig } from "@/ai/autofill";
import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { AiMark } from "@/ui/ai/mark";
import { Icon } from "@/ui/icon";
import { AlignLeft, Globe, Hash, type LucideIcon, PenLine, Shapes, Smile } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { useId, useMemo, useState } from "react";
import { propertyRegistry, propertyTypeGroups } from "../properties/registry";
import type { PropertyTypeId } from "../properties/registry.types";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";
import { requestAutofillPanel } from "./autofill-request";
import { propertyIcons } from "./layout-meta";
import { requestRename } from "./rename-request";
import { NUMBER_FORMAT_NAMES, type TypeSuggestion, suggestPropertyType } from "./suggest";

const groupLabels = { basic: "Basic", advanced: "Advanced", computed: "Automatic" } as const;

/**
 * Ready-made AI properties: the type and autofill setting each one needs, so “a summary of
 * every row” is one pick rather than make a text property, open its menu, find Autofill. The
 * new property's menu then opens on its Autofill panel to fill the rows (or, for Custom, to
 * say what goes there).
 */
const AI_PRESETS: {
  name: string;
  type: PropertyTypeId;
  icon: LucideIcon;
  ai: AutofillConfig;
  options?: { name: string; color: string }[];
}[] = [
  { name: "Summary", type: "text", icon: AlignLeft, ai: { kind: "summary" } },
  {
    name: "Keywords",
    type: "multi_select",
    icon: Hash,
    ai: { kind: "keywords", allowNewOptions: true },
  },
  {
    name: "Category",
    type: "select",
    icon: Shapes,
    ai: { kind: "categorize", allowNewOptions: true },
  },
  {
    name: "Sentiment",
    type: "select",
    icon: Smile,
    ai: { kind: "sentiment" },
    options: [
      { name: "Positive", color: "green" },
      { name: "Neutral", color: "gray" },
      { name: "Negative", color: "red" },
    ],
  },
  { name: "Translation", type: "text", icon: Globe, ai: { kind: "translate" } },
  { name: "Custom", type: "text", icon: PenLine, ai: { kind: "custom" } },
];

/** The highlighted row Enter picks while the name field has focus. */
const enterTargetClass = "bg-[var(--bg-hover)]";

export function NewPropertyMenu({
  store,
  children,
}: {
  store: DatabaseStore;
  children: React.ReactNode;
}) {
  const { database, refresh } = store;
  const { toast } = useToast();
  const ai = useAi();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [nameFocused, setNameFocused] = useState(false);
  const targetId = useId();
  const typed = name.trim();
  // The name says what the property holds: "Due date" is a date, "Budget" money.
  const suggestion = useMemo(() => (typed ? suggestPropertyType(typed) : null), [typed]);
  // What Enter makes: the suggestion, or text when the name gives nothing away.
  const target: TypeSuggestion | null = typed ? (suggestion ?? { type: "text" }) : null;
  // A suggestion with a format ("Number as dollars") leaves plain Number in its group.
  const moved = suggestion && !suggestion.config ? suggestion.type : null;

  const create = async ({ type, config }: TypeSuggestion) => {
    if (!database) return;
    try {
      const { property } = await apiPost<{ property: PropertyDTO }>(
        `/api/databases/${database.pageId}/properties`,
        {
          name: typed || propertyRegistry[type].label,
          type,
          ...(config ? { config } : {}),
        },
      );
      requestRename(property.id);
      refresh();
    } catch (e) {
      toast((e as Error).message || "Could not add the property", { tone: "error" });
    }
  };

  const createAi = async (preset: (typeof AI_PRESETS)[number]) => {
    if (!database) return;
    try {
      const { property } = await apiPost<{ property: PropertyDTO }>(
        `/api/databases/${database.pageId}/properties`,
        {
          name: typed || preset.name,
          type: preset.type,
          config: { ai: preset.ai },
          ...(preset.options ? { options: preset.options } : {}),
        },
      );
      requestAutofillPanel(property.id);
      refresh();
    } catch (e) {
      toast((e as Error).message || "Could not add the property", { tone: "error" });
    }
  };

  const item = (type: PropertyTypeId, extra?: { config?: TypeSuggestion["config"] }) => {
    const isTarget =
      nameFocused && target?.type === type && target.config?.format === extra?.config?.format;
    const format = extra?.config?.format;
    return (
      <MenuItem
        key={`${type}${format ?? ""}`}
        id={isTarget ? targetId : undefined}
        icon={<Icon name={propertyIcons[type] ?? "Square"} size={15} />}
        shortcut={isTarget ? "Enter" : undefined}
        className={cn(isTarget && enterTargetClass)}
        onSelect={() => void create({ type, ...extra })}
      >
        {propertyRegistry[type].label}
        {format ? (
          <span className="text-[var(--text-secondary)]"> · {NUMBER_FORMAT_NAMES[format]}</span>
        ) : null}
      </MenuItem>
    );
  };

  return (
    <Menu
      open={open}
      onOpenChange={(next) => {
        if (next) setName("");
        setOpen(next);
      }}
    >
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent align="end" className="w-[240px]">
        <div className="px-1 pb-1.5 pt-1">
          <Input
            autoFocus
            aria-label="Property name"
            // Says which type Enter makes, as the highlighted row shows it.
            aria-describedby={target ? targetId : undefined}
            placeholder="Property name"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            onFocus={() => setNameFocused(true)}
            onBlur={() => setNameFocused(false)}
            onKeyDown={(e) => {
              // Typed characters would otherwise run the menu's type-ahead and pull focus away.
              if (e.key.length === 1) e.stopPropagation();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                e.currentTarget
                  .closest('[role="menu"]')
                  ?.querySelector<HTMLElement>('[role="menuitem"]')
                  ?.focus();
              }
              // The Enter that confirms an input method's composition is not a pick.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && target) {
                e.preventDefault();
                setOpen(false);
                void create(target);
              }
            }}
          />
        </div>
        {suggestion ? (
          <>
            <MenuLabel>Suggested</MenuLabel>
            {item(suggestion.type, { config: suggestion.config })}
            <MenuSeparator />
          </>
        ) : null}
        {ai.can("autofill") ? (
          <>
            <MenuSub>
              <MenuSubTrigger icon={<AiMark size={15} />}>AI autofill</MenuSubTrigger>
              <MenuSubContent className="w-[260px]">
                <MenuLabel>Fills itself in from each row</MenuLabel>
                {AI_PRESETS.map((preset) => (
                  <MenuItem
                    key={preset.ai.kind}
                    icon={<preset.icon size={15} />}
                    onSelect={() => void createAi(preset)}
                  >
                    <span className="flex min-w-0 flex-col py-0.5">
                      <span>{AUTOFILL_KIND_META[preset.ai.kind].label}</span>
                      <span className="truncate text-[12px] leading-4 text-[var(--text-tertiary)]">
                        {AUTOFILL_KIND_META[preset.ai.kind].hint}
                      </span>
                    </span>
                  </MenuItem>
                ))}
              </MenuSubContent>
            </MenuSub>
            <MenuSeparator />
          </>
        ) : null}
        {(["basic", "advanced", "computed"] as const).map((group) => (
          <div key={group}>
            <MenuLabel>{groupLabels[group]}</MenuLabel>
            {propertyTypeGroups[group]
              .filter((p) => p.id !== "title" && p.id !== moved)
              .map((p) => item(p.id))}
          </div>
        ))}
      </MenuContent>
    </Menu>
  );
}
