"use client";

import { autofillOf, canAutofill } from "@/ai/autofill";
import { useAi } from "@/ai/context";
import { apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import { inlineToPlain } from "@/lib/rich-text";
import { AiMark } from "@/ui/ai";
import { useConfirm } from "@/ui/confirm";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/ui/context-menu";
import { IconPicker } from "@/ui/emoji-picker";
import { Icon } from "@/ui/icon";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  CopyPlus,
  EyeOff,
  Pencil,
  Settings2,
  Trash2,
  WrapText,
} from "@/ui/icons";
import { Input } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { ContextMenuEntries, MenuEntries } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { convertibleTypes, isDestructive } from "../convert";
import { type LineMode, lineMode, lineModeConfig, supportsLines } from "../lines";
import type { NumberFormat } from "../properties/number";
import { propertyRegistry } from "../properties/registry";
import type { PropertyTypeId } from "../properties/registry.types";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";
import { onAutofillRequest, takeAutofillRequest } from "./autofill-request";
import { onRenameRequest, takeRenameRequest } from "./rename-request";
import { dataOpsEntries } from "./data-ops/entries";
import { propertyIconOf, propertyIcons } from "./layout-meta";
import { PropertyConfigEditor } from "./property-config";
import { NUMBER_FORMAT_NAMES, allRowsLoaded, fittingType } from "./suggest";

const DUPLICABLE_WITH_VALUES = new Set([
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "person",
  "checkbox",
  "url",
  "email",
  "phone",
  "relation",
  "place",
]);

const AutofillConfigEditor = dynamic(
  () => import("./ai/autofill-config").then((m) => m.AutofillConfigEditor),
  { ssr: false, loading: () => <div className="h-[72px] w-[280px]" /> },
);

/**
 * The property actions that do not need a form, as menu entries. The column
 * header's dropdown and its right-click menu are both built from these.
 */
export function usePropertyEntries(property: PropertyDTO, store: DatabaseStore) {
  const { refresh, view, updateView, database } = store;
  const { toast } = useToast();
  const confirm = useConfirm();
  const title = property.type === "title";
  const visibleIds = () => view?.visibleProperties ?? database?.properties.map((p) => p.id) ?? [];
  const position = visibleIds().indexOf(property.id);
  const fail = (fallback: string) => (e: unknown) =>
    toast((e as Error).message || fallback, { tone: "error" });

  const move = (step: -1 | 1) => {
    const visible = visibleIds();
    const index = visible.indexOf(property.id);
    const target = index + step;
    if (index < 0 || target < 0 || target >= visible.length) return;
    const next = [...visible];
    next.splice(target, 0, ...next.splice(index, 1));
    updateView({ visibleProperties: next });
  };

  const duplicate = async (withValues: boolean) => {
    try {
      await apiPost(`/api/properties/${property.id}/duplicate`, { withValues });
      refresh();
    } catch (e) {
      fail("Could not duplicate the property")(e);
    }
  };

  // A text column whose loaded values are all dates, numbers, links… offers that type first.
  // Only when the view holds every row: "fits all 8 values" must not leave out ones a filter,
  // a search or paging hides.
  const complete = allRowsLoaded({
    layout: view?.layout,
    filter: store.localState.filter ?? view?.filter,
    search: store.localState.search,
    result: store.result,
  });
  const fit = useMemo(() => {
    if (property.type !== "text" || !complete) return null;
    const rows = [...store.rows, ...(store.groups ?? []).flatMap((g) => g.rows ?? [])];
    const seen = new Set<string>();
    const texts: string[] = [];
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      texts.push(inlineToPlain(row.values[property.id]));
    }
    // Every column's menu is built on each change, so most text columns, which fit nothing,
    // are turned away on a first handful before the rest are read.
    if (texts.length > 60 && !fittingType(texts.filter((t) => t.trim()).slice(0, 40))) return null;
    return fittingType(texts);
  }, [property.type, property.id, complete, store.rows, store.groups]);

  const convert = async (next: PropertyTypeId, format?: NumberFormat) => {
    if (
      isDestructive(property.type, next) &&
      !(await confirm({
        title: `Change “${property.name}” to ${propertyRegistry[next].label}?`,
        description: "Values that do not fit the new type are lost.",
        confirmLabel: "Change type",
      }))
    )
      return;
    try {
      await apiPost(`/api/properties/${property.id}/convert`, { type: next });
      // "45%" converts to 0.45, so a column of percents or prices keeps showing them that way.
      if (format) await apiPatch(`/api/properties/${property.id}`, { config: { format } });
      refresh();
      toast(
        `Changed to ${propertyRegistry[next].label}${format ? `, shown as ${NUMBER_FORMAT_NAMES[format]}` : ""}`,
      );
    } catch (e) {
      fail("Could not change the property type")(e);
    }
  };

  const typeItem = (next: PropertyTypeId): MenuInput => ({
    type: "item",
    label: propertyRegistry[next].label,
    icon: <Icon name={propertyIcons[next] ?? "Square"} size={15} />,
    onSelect: () => void convert(next),
  });

  const type: MenuInput = {
    type: "sub",
    label: `Type: ${propertyRegistry[property.type].label}`,
    icon: <Icon name={propertyIconOf(property)} size={15} />,
    entries: [
      fit && {
        type: "item",
        label: (
          <span className="flex items-baseline justify-between gap-3">
            <span>{propertyRegistry[fit.type].label}</span>
            <span className="text-[12px] text-[var(--text-secondary)]">
              {fit.count === 1 ? "fits its 1 value" : `fits all ${fit.count} values`}
            </span>
          </span>
        ),
        icon: <Icon name={propertyIcons[fit.type] ?? "Square"} size={15} />,
        onSelect: () => void convert(fit.type, fit.format),
      },
      fit && { type: "separator" },
      ...convertibleTypes(property.type)
        .filter((next) => next !== fit?.type)
        .map(typeItem),
    ],
  };

  const manage: MenuInput[] = [
    {
      type: "item",
      label: "Hide in view",
      icon: <EyeOff size={15} />,
      disabled: title,
      onSelect: () =>
        updateView({ visibleProperties: visibleIds().filter((v) => v !== property.id) }),
    },
    {
      type: "item",
      label: "Move left",
      icon: <ArrowLeft size={15} />,
      disabled: position <= 0,
      onSelect: () => move(-1),
    },
    {
      type: "item",
      label: "Move right",
      icon: <ArrowRight size={15} />,
      disabled: position < 0 || position >= visibleIds().length - 1,
      onSelect: () => move(1),
    },
    { type: "separator" },
    {
      type: "item",
      label: "Duplicate property",
      icon: <Copy size={15} />,
      disabled: title,
      onSelect: () => void duplicate(false),
    },
    DUPLICABLE_WITH_VALUES.has(property.type) && {
      type: "item",
      label: "Duplicate with values",
      icon: <CopyPlus size={15} />,
      onSelect: () => void duplicate(true),
    },
    { type: "separator" },
    ...dataOpsEntries(property),
  ];

  const remove: MenuInput = {
    type: "item",
    label: "Delete property",
    icon: <Trash2 size={15} />,
    danger: true,
    disabled: title,
    onSelect: async () => {
      try {
        await apiDelete(`/api/properties/${property.id}`);
        refresh();
        toast("Property deleted. It can be restored for 30 days.", {
          action: {
            label: "Undo",
            onClick: async () => {
              try {
                await apiPost(`/api/properties/${property.id}/restore`);
                refresh();
              } catch (e) {
                fail("Could not restore the property")(e);
              }
            },
          },
        });
      } catch (e) {
        fail("Could not delete the property")(e);
      }
    },
  };

  const mode = lineMode(property);
  const lines: MenuInput | false = supportsLines(property) && {
    type: "sub",
    label: (
      <span className="flex items-baseline justify-between gap-3">
        <span>Lines</span>
        <span className="text-[12px] text-[var(--text-secondary)]">{LINE_LABELS[mode]}</span>
      </span>
    ),
    icon: <WrapText size={15} />,
    entries: [
      {
        type: "radios",
        value: mode,
        onChange: (next) => void setLines(next as LineMode),
        options: (["auto", "multiple", "single"] as const).map((m) => ({
          value: m,
          label: (
            <span className="flex flex-col">
              <span>{LINE_LABELS[m]}</span>
              <span className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
                {LINE_HINTS[m]}
              </span>
            </span>
          ),
        })),
      },
    ],
  };

  async function setLines(next: LineMode) {
    if (next === mode) return;
    try {
      await apiPatch(`/api/properties/${property.id}`, { config: lineModeConfig(next) });
      refresh();
    } catch (e) {
      fail("Could not change how the property shows")(e);
    }
  }

  return { type, lines, manage, remove };
}

const LINE_LABELS: Record<LineMode, string> = {
  auto: "Automatic",
  multiple: "Multiple lines",
  single: "One line",
};

const LINE_HINTS: Record<LineMode, string> = {
  auto: "Long values wrap on pages",
  multiple: "On pages and in tables",
  single: "Cut off at the edge",
};

export function PropertyMenu({
  property,
  store,
  children,
  extra,
  open,
  onOpenChange,
  contextMenu,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
  children: React.ReactNode;
  extra?: React.ReactNode;
  /** Controlled open state, so a right-click menu can open this one. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Also give the trigger a right-click menu with the same actions. */
  contextMenu?: boolean;
}) {
  const { refresh } = store;
  const { toast } = useToast();
  const ai = useAi();
  // Offered where AI is on; a property that already autofills keeps its entry either way, so
  // it can still be read and turned off.
  const autofill = canAutofill(property.type) && (ai.can("autofill") || !!autofillOf(property));
  const [name, setName] = useState(property.name);
  const [innerOpen, setInnerOpen] = useState(false);
  const editRequested = useRef(false);
  const entries = usePropertyEntries(property, store);
  const isOpen = open ?? innerOpen;
  // Opened just after the property was made with autofill on: the menu is its Autofill panel
  // alone, where the instruction goes and the rows get filled, rather than one row among many.
  const [setup, setSetup] = useState(false);
  const changeOpen = (next: boolean) => {
    setInnerOpen(next);
    if (!next) setSetup(false);
    onOpenChange?.(next);
  };
  const changeOpenRef = useRef(changeOpen);
  changeOpenRef.current = changeOpen;

  useEffect(() => {
    if (!autofill) return;
    const take = () => {
      if (!takeAutofillRequest(property.id)) return;
      setSetup(true);
      changeOpenRef.current(true);
    };
    take();
    return onAutofillRequest((id) => {
      if (id === property.id) take();
    });
  }, [autofill, property.id]);

  // Opened just after a basic property was made: the menu opens with its name selected, ready to
  // be typed over. Not gated on autofill, unlike the request above.
  const nameInput = useRef<HTMLInputElement | null>(null);
  const focusName = useRef(false);
  useEffect(() => {
    const take = () => {
      if (!takeRenameRequest(property.id)) return;
      focusName.current = true;
      changeOpenRef.current(true);
    };
    take();
    return onRenameRequest((id) => {
      if (id === property.id) take();
    });
  }, [property.id]);
  // The menu focuses its first item as it opens, so the name is focused a frame later.
  useEffect(() => {
    if (!isOpen || !focusName.current) return;
    focusName.current = false;
    const frame = requestAnimationFrame(() => {
      nameInput.current?.focus();
      nameInput.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const setIcon = async (icon: string | null) => {
    try {
      await apiPatch(`/api/properties/${property.id}`, { config: { icon } });
      refresh();
    } catch (e) {
      toast((e as Error).message || "Could not change the icon", { tone: "error" });
    }
  };

  const rename = async () => {
    const next = name.trim();
    if (!next || next === property.name) {
      setName(property.name);
      return;
    }
    try {
      await apiPatch(`/api/properties/${property.id}`, { name: next });
      refresh();
    } catch (e) {
      setName(property.name);
      toast((e as Error).message || "Could not rename the property", { tone: "error" });
    }
  };

  return (
    <Menu open={isOpen} onOpenChange={changeOpen}>
      {contextMenu ? (
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <MenuTrigger asChild>{children}</MenuTrigger>
          </ContextMenuTrigger>
          <ContextMenuContent
            onCloseAutoFocus={(event) => {
              if (!editRequested.current) return;
              editRequested.current = false;
              event.preventDefault();
            }}
          >
            <ContextMenuEntries
              entries={[
                {
                  type: "item",
                  label: "Edit property",
                  icon: <Pencil size={15} />,
                  onSelect: () => {
                    editRequested.current = true;
                    changeOpen(true);
                  },
                },
                { type: "separator" },
                entries.type,
                entries.lines,
                ...entries.manage,
                { type: "separator" },
                entries.remove,
              ]}
            />
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        <MenuTrigger asChild>{children}</MenuTrigger>
      )}
      <MenuContent className={setup ? "w-auto p-0" : "w-[260px]"}>
        <div className={setup ? "px-2.5 pt-2.5" : "px-1 pb-1.5 pt-1"}>
          <Input
            ref={nameInput}
            aria-label="Property name"
            placeholder="Property name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              // Typed characters would otherwise run the menu's type-ahead and pull focus away.
              if (e.key.length === 1) e.stopPropagation();
            }}
          />
        </div>
        {setup ? (
          <AutofillConfigEditor property={property} store={store} autoFocus />
        ) : (
          <>
            <MenuEntries entries={[entries.type]} />
            <MenuSub>
              <MenuSubTrigger icon={<Icon name={propertyIconOf(property)} size={15} />}>
                <span className="flex items-baseline justify-between gap-3">
                  <span>Icon</span>
                  {property.config?.icon ? (
                    <span className="text-[12px] text-[var(--text-secondary)]">Custom</span>
                  ) : null}
                </span>
              </MenuSubTrigger>
              <MenuSubContent className="w-auto p-0">
                <IconPicker
                  value={
                    property.config?.icon ? { type: "lucide", name: property.config.icon } : null
                  }
                  allowedTabs={["Icons"]}
                  onChange={(picked) => {
                    if (picked?.type === "lucide") void setIcon(picked.name);
                  }}
                  onRemove={property.config?.icon ? () => void setIcon(null) : undefined}
                />
              </MenuSubContent>
            </MenuSub>
            <MenuSub>
              <MenuSubTrigger icon={<Settings2 size={15} />}>Configure</MenuSubTrigger>
              <MenuSubContent>
                <PropertyConfigEditor property={property} store={store} />
              </MenuSubContent>
            </MenuSub>
            {autofill ? (
              <MenuSub>
                <MenuSubTrigger icon={<AiMark size={15} tone="current" />}>
                  <span className="flex items-baseline justify-between gap-3">
                    <span>Autofill</span>
                    {autofillOf(property) ? (
                      <span className="text-[12px] text-[var(--text-secondary)]">On</span>
                    ) : null}
                  </span>
                </MenuSubTrigger>
                <MenuSubContent>
                  {ai.can("autofill") ? (
                    <AutofillConfigEditor property={property} store={store} />
                  ) : (
                    <p className="w-[240px] p-3 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                      Autofill is turned off in this workspace, so this property keeps the values it
                      has.
                    </p>
                  )}
                </MenuSubContent>
              </MenuSub>
            ) : null}
            <MenuEntries entries={[entries.lines]} />
            {extra}
            <MenuSeparator />
            <MenuEntries entries={entries.manage} />
            <MenuSeparator />
            <MenuEntries entries={[entries.remove]} />
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
