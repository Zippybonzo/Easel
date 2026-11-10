"use client";

import { cn } from "@/lib/cn";
import { apiPatch } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import { ArrowDown, ArrowUp, MoreHorizontal, Plus, Trash2 } from "@/ui/icons";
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
import { useMemo, useState } from "react";
import {
  MAX_LAYOUT_SECTIONS,
  type RowLayout,
  type RowLayoutSection,
  normalizeRowLayout,
  withKnownProperties,
} from "../row-layout";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";
import { propertyIcons } from "./layout-meta";
import { RowLayoutView } from "./row-layout-view";
import { ToggleRow } from "./settings-rows";

type Place = { kind: "group"; id: string } | { kind: "panel" } | { kind: "hidden" };

const newId = () => `group-${Math.random().toString(36).slice(2, 8)}`;

function moveProperty(layout: RowLayout, propertyId: string, to: Place): RowLayout {
  const sections = layout.sections.map((s) =>
    s.type === "properties"
      ? { ...s, propertyIds: s.propertyIds.filter((id) => id !== propertyId) }
      : s,
  ) as RowLayoutSection[];
  const panel = layout.panel.filter((id) => id !== propertyId);
  if (to.kind === "panel") panel.push(propertyId);
  if (to.kind === "group") {
    const target = sections.find((s) => s.id === to.id);
    if (target?.type === "properties") target.propertyIds.push(propertyId);
  }
  return { ...layout, sections, panel };
}

function shift<T>(list: T[], index: number, by: -1 | 1): T[] {
  const next = [...list];
  const to = index + by;
  if (to < 0 || to >= next.length) return list;
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

export function RowLayoutDialog({
  store,
  onClose,
}: {
  store: DatabaseStore;
  templates?: { id: string; title: string }[];
  onClose: () => void;
}) {
  const { toast } = useToast();
  const database = store.database!;
  const properties = useMemo(
    () => database.properties.filter((p) => p.type !== "title"),
    [database.properties],
  );
  const byId = useMemo(() => new Map(properties.map((p) => [p.id, p])), [properties]);
  const [layout, setLayout] = useState<RowLayout>(() =>
    normalizeRowLayout(database.rowLayout, database.properties),
  );
  const [saving, setSaving] = useState(false);

  const placed = new Set([
    ...layout.sections.flatMap((s) => (s.type === "properties" ? s.propertyIds : [])),
    ...layout.panel,
  ]);
  const hidden = properties.filter((p) => !placed.has(p.id));
  const groups = layout.sections.filter(
    (s): s is Extract<RowLayoutSection, { type: "properties" }> => s.type === "properties",
  );

  const place = (propertyId: string, to: Place) =>
    setLayout((l) => moveProperty(l, propertyId, to));
  const updateSection = (id: string, patch: Partial<RowLayoutSection>) =>
    setLayout((l) => ({
      ...l,
      sections: l.sections.map((s) => (s.id === id ? ({ ...s, ...patch } as RowLayoutSection) : s)),
    }));

  const save = async (reset: boolean) => {
    setSaving(true);
    try {
      await apiPatch(`/api/databases/${database.pageId}/settings`, {
        rowLayout: reset ? null : withKnownProperties(layout, database.properties),
      });
      store.refresh();
      toast(reset ? "Layout reset" : "Layout applied to all pages");
      onClose();
    } catch (e) {
      toast((e as Error).message || "Could not save the layout", { tone: "error" });
      setSaving(false);
    }
  };

  const propertyRow = (property: PropertyDTO, current: Place) => (
    <div
      key={property.id}
      className="group flex h-8 items-center gap-2 rounded-[6px] px-2 text-[14px] hover:bg-[var(--bg-hover)]"
    >
      <span className="text-[var(--text-tertiary)]">
        <Icon name={propertyIcons[property.type] ?? "Square"} size={14} />
      </span>
      <span className="min-w-0 flex-1 truncate">{property.name}</span>
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={`Move ${property.name}`}
            className="easel-hover flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
          >
            <MoreHorizontal size={14} />
          </button>
        </MenuTrigger>
        <MenuContent align="end" className="w-[200px]">
          <MenuLabel>Move to</MenuLabel>
          {groups.map((g, i) =>
            current.kind === "group" && current.id === g.id ? null : (
              <MenuItem key={g.id} onSelect={() => place(property.id, { kind: "group", id: g.id })}>
                {g.title || `Property group ${i + 1}`}
              </MenuItem>
            ),
          )}
          {current.kind !== "panel" ? (
            <MenuItem onSelect={() => place(property.id, { kind: "panel" })}>Side panel</MenuItem>
          ) : null}
          {current.kind !== "hidden" ? (
            <>
              <MenuSeparator />
              <MenuItem onSelect={() => place(property.id, { kind: "hidden" })}>Hide</MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>
    </div>
  );

  const preview = (ids: string[]) => (
    <div className="flex flex-col gap-0.5">
      {ids.map((id) => {
        const property = byId.get(id);
        if (!property) return null;
        return (
          <div key={id} className="flex items-center gap-2 text-[13px]">
            <span className="flex h-6 w-[130px] shrink-0 items-center gap-1.5 text-[var(--text-secondary)]">
              {layout.options.propertyIcons ? (
                <Icon name={propertyIcons[property.type] ?? "Square"} size={13} />
              ) : null}
              <span className="truncate">{property.name}</span>
            </span>
            <span className="text-[var(--text-quaternary)]">Empty</span>
          </div>
        );
      })}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent maxWidth={960}>
        <DialogHeader
          title="Customize layout"
          description={`Applies to every page in ${database.title || "this database"}, including templates.`}
        />
        <DialogBody className="!p-0">
          <div className="grid min-h-[360px] md:grid-cols-[1fr_320px]">
            <div className="border-b border-[var(--border)] bg-[var(--bg-secondary)] p-5 md:border-b-0 md:border-r">
              <p className="mb-3 text-[12px] font-medium text-[var(--text-tertiary)]">Preview</p>
              <div
                className="rounded-[12px] bg-[var(--bg-primary)] p-5"
                style={{ boxShadow: "var(--shadow-card)" }}
              >
                <p className="mb-4 text-[26px] font-bold text-[var(--text-quaternary)]">Untitled</p>
                <RowLayoutView
                  layout={layout}
                  group={preview}
                  content={
                    <div className="mt-2 border-t border-[var(--border)] pt-3 text-[13px] text-[var(--text-quaternary)]">
                      Page content
                    </div>
                  }
                />
              </div>
            </div>

            <div className="flex flex-col gap-5 p-4">
              <div className="flex flex-col gap-3">
                {layout.sections.map((section, index) => (
                  <div
                    key={section.id}
                    className="rounded-[10px] border border-[var(--border)] p-2"
                  >
                    <div className="mb-1 flex items-center gap-1">
                      {section.type === "properties" ? (
                        <Input
                          aria-label="Group name"
                          placeholder={`Property group ${groups.indexOf(section) + 1}`}
                          value={section.title ?? ""}
                          maxLength={80}
                          onChange={(e) => updateSection(section.id, { title: e.target.value })}
                          className="h-7 flex-1 text-[13px]"
                        />
                      ) : (
                        <span className="flex-1 px-1.5 text-[13px] font-medium">Page content</span>
                      )}
                      <button
                        type="button"
                        aria-label="Move up"
                        disabled={index === 0}
                        className="easel-hover flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] enabled:hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        onClick={() =>
                          setLayout((l) => ({ ...l, sections: shift(l.sections, index, -1) }))
                        }
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label="Move down"
                        disabled={index === layout.sections.length - 1}
                        className="easel-hover flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] enabled:hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        onClick={() =>
                          setLayout((l) => ({ ...l, sections: shift(l.sections, index, 1) }))
                        }
                      >
                        <ArrowDown size={13} />
                      </button>
                      {section.type === "properties" ? (
                        <button
                          type="button"
                          aria-label="Remove group"
                          className="easel-hover flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
                          onClick={() =>
                            setLayout((l) => ({
                              ...l,
                              sections: l.sections.filter((s) => s.id !== section.id),
                            }))
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      ) : null}
                    </div>
                    {section.type === "properties" ? (
                      section.propertyIds.length ? (
                        section.propertyIds.map((id) => {
                          const property = byId.get(id);
                          return property
                            ? propertyRow(property, { kind: "group", id: section.id })
                            : null;
                        })
                      ) : (
                        <p className="px-2 py-1 text-[13px] text-[var(--text-quaternary)]">
                          No properties
                        </p>
                      )
                    ) : null}
                  </div>
                ))}
                <Button
                  size="sm"
                  variant="subtle"
                  className="self-start"
                  disabled={layout.sections.length >= MAX_LAYOUT_SECTIONS}
                  onClick={() =>
                    setLayout((l) => ({
                      ...l,
                      sections: [
                        ...l.sections.filter((s) => s.type === "properties"),
                        { id: newId(), type: "properties", propertyIds: [] },
                        ...l.sections.filter((s) => s.type === "content"),
                      ] as RowLayoutSection[],
                    }))
                  }
                >
                  <Plus size={14} /> Add property group
                </Button>
              </div>

              <div>
                <p className="mb-1 px-1 text-[12px] font-medium text-[var(--text-tertiary)]">
                  Side panel
                </p>
                {layout.panel.length ? (
                  layout.panel.map((id) => {
                    const property = byId.get(id);
                    return property ? propertyRow(property, { kind: "panel" }) : null;
                  })
                ) : (
                  <p className="px-2 text-[13px] text-[var(--text-quaternary)]">
                    Move properties here to show them beside the page.
                  </p>
                )}
              </div>

              {hidden.length ? (
                <div>
                  <p className="mb-1 px-1 text-[12px] font-medium text-[var(--text-tertiary)]">
                    Hidden
                  </p>
                  {hidden.map((p) => propertyRow(p, { kind: "hidden" }))}
                </div>
              ) : null}

              <div>
                <p className="mb-1 px-1 text-[12px] font-medium text-[var(--text-tertiary)]">
                  Options
                </p>
                <ToggleRow
                  label="Property icons"
                  checked={layout.options.propertyIcons}
                  onChange={(v) =>
                    setLayout((l) => ({ ...l, options: { ...l.options, propertyIcons: v } }))
                  }
                />
              </div>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="subtle"
            className="mr-auto"
            disabled={saving}
            onClick={() => void save(true)}
          >
            Reset to default
          </Button>
          <Button variant="default" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void save(false)}>
            Apply to all pages
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
