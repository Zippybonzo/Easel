"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { useMemo, useRef, useState } from "react";
import { propertyRegistry, propertyTypeGroups } from "../properties/registry";
import type { PropertyTypeId } from "../properties/registry.types";
import type { DatabaseStore } from "../store";
import { propertyIcons } from "./layout-meta";
import { NUMBER_FORMAT_NAMES, type TypeSuggestion, suggestPropertyType } from "./suggest";

const groupLabels = { basic: "Basic", advanced: "Advanced", computed: "Automatic" } as const;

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
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [nameFocused, setNameFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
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
      await apiPost(`/api/databases/${database.pageId}/properties`, {
        name: typed || propertyRegistry[type].label,
        type,
        ...(config ? { config } : {}),
      });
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
        icon={<Icon name={propertyIcons[type] ?? "Square"} size={15} />}
        shortcut={isTarget ? "Enter" : undefined}
        className={cn(isTarget && enterTargetClass)}
        onSelect={() => void create({ type, ...extra })}
      >
        {propertyRegistry[type].label}
        {format ? (
          <span className="text-[var(--text-secondary)]">
            {" "}
            · {format === "percent" ? "Percent" : `In ${NUMBER_FORMAT_NAMES[format]}`}
          </span>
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
      <MenuContent
        align="end"
        className="w-[240px]"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <div className="px-1 pb-1.5 pt-1">
          <Input
            ref={inputRef}
            aria-label="Property name"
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
