"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import {
  DEFAULT_PRESET_ID,
  MAX_PRESETS,
  RECENTS_LIMITS,
  SIDEBAR_ITEMS,
  SIDEBAR_SECTION_IDS,
  type SidebarPreset,
  type SidebarSectionId,
  defaultItems,
  newPresetId,
} from "@/lib/sidebar-prefs";
import { MoreHorizontal, Plus, RotateCcw, Trash2 } from "@/ui/icons";
import { useEffect, useState } from "react";
import { Button, iconButtonClass } from "../../button";
import { Input, Select, Switch } from "../../inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../../menu";
import { CLOSE_SETTINGS_EVENT } from "../shell-events";
import { editLayout } from "../sidebar-layouts";
import { updateSidebarPrefs, useSidebarPrefs } from "../sidebar-prefs";
import { PRESET_ICONS, PresetIcon, type PresetIconName } from "../sidebar-preset-icon";
import { TeamspaceTile } from "../teamspace-tile";
import { SettingsPage, SettingsRow, SettingsSection } from "./primitives";

export function SidebarSettings() {
  const [prefs] = useSidebarPrefs();
  const [selectedId, setSelectedId] = useState(prefs.activePresetId);
  const selected = prefs.presets.find((p) => p.id === selectedId) ?? prefs.presets[0]!;

  const setPreset = (id: string, patch: Partial<SidebarPreset>) =>
    updateSidebarPrefs((prev) => ({
      presets: prev.presets.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));

  const addPreset = () => {
    const id = newPresetId(prefs.presets);
    updateSidebarPrefs((prev) => ({
      presets: [
        ...prev.presets,
        { id, name: `Layout ${prev.presets.length + 1}`, icon: "star", items: defaultItems() },
      ],
      activePresetId: id,
    }));
    setSelectedId(id);
  };

  const removePreset = (id: string) => {
    updateSidebarPrefs((prev) => ({
      presets: prev.presets.filter((p) => p.id !== id),
      activePresetId: prev.activePresetId === id ? DEFAULT_PRESET_ID : prev.activePresetId,
    }));
    setSelectedId(DEFAULT_PRESET_ID);
  };

  const duplicatePreset = (preset: SidebarPreset) => {
    const id = newPresetId(prefs.presets);
    updateSidebarPrefs((prev) => ({
      presets: [...prev.presets, { ...preset, id, name: `${preset.name} copy` }],
    }));
    setSelectedId(id);
  };

  const toggleCollapsed = (id: SidebarSectionId, collapsed: boolean) =>
    updateSidebarPrefs((prev) => ({
      collapsedByDefault: collapsed
        ? [...prev.collapsedByDefault, id]
        : prev.collapsedByDefault.filter((s) => s !== id),
    }));

  return (
    <SettingsPage
      title="Sidebar"
      description="Choose what appears in the sidebar and how it behaves. Changes apply right away."
    >
      <SettingsSection
        title="Layouts"
        description="Each layout is its own arrangement of the sidebar. With more than one, switch between them from the workspace menu, under Appearance."
      >
        <div className="flex flex-col gap-5 py-2 md:flex-row md:gap-6">
          <div className="flex shrink-0 flex-col gap-px md:w-[188px]">
            {prefs.presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedId(p.id)}
                aria-pressed={p.id === selected.id}
                className={cn(
                  "easel-hover flex h-[30px] items-center gap-2 rounded-[6px] px-2 text-left text-[14px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
                  p.id === selected.id
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                )}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                  <PresetIcon icon={p.icon} name={p.name} size={15} />
                </span>
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {p.id === DEFAULT_PRESET_ID ? (
                  <span className="shrink-0 text-[12px] font-normal text-[var(--text-tertiary)]">
                    Default
                  </span>
                ) : p.id === prefs.activePresetId ? (
                  <span
                    role="img"
                    aria-label="In use"
                    className="mr-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                  />
                ) : null}
              </button>
            ))}
            {prefs.presets.length < MAX_PRESETS ? (
              <button
                type="button"
                onClick={addPreset}
                className="easel-hover flex h-[30px] items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)]"
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
                  <Plus size={15} />
                </span>
                New layout
              </button>
            ) : null}
          </div>
          <PresetEditor
            key={selected.id}
            preset={selected}
            active={selected.id === prefs.activePresetId}
            onChange={(patch) => setPreset(selected.id, patch)}
            onActivate={() => updateSidebarPrefs({ activePresetId: selected.id })}
            onDuplicate={
              prefs.presets.length < MAX_PRESETS ? () => duplicatePreset(selected) : undefined
            }
            onDelete={
              selected.id === DEFAULT_PRESET_ID ? undefined : () => removePreset(selected.id)
            }
            onEditInSidebar={() => {
              window.dispatchEvent(new Event(CLOSE_SETTINGS_EVENT));
              editLayout(selected.id);
            }}
          />
        </div>
      </SettingsSection>

      <SettingsSection title="Behaviour">
        <SettingsRow
          label="Density"
          description="Compact fits more pages on screen."
          control={
            <Select
              value={prefs.density}
              onValueChange={(v) =>
                updateSidebarPrefs({ density: v === "compact" ? "compact" : "comfortable" })
              }
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
            />
          }
        />
        <SettingsRow
          label="Recent pages"
          description="How many pages Recents shows."
          control={
            <Select
              value={String(prefs.recentsLimit)}
              onValueChange={(v) => updateSidebarPrefs({ recentsLimit: Number(v) })}
              options={RECENTS_LIMITS.map((n) => ({ value: String(n), label: String(n) }))}
            />
          }
        />
        <SettingsRow
          label="Show page counts"
          description="A quiet count beside sections and teamspaces."
          htmlFor="sbs-counts"
          control={
            <Switch
              id="sbs-counts"
              checked={prefs.showCounts}
              onCheckedChange={(showCounts) => updateSidebarPrefs({ showCounts })}
            />
          }
        />
        <SettingsRow
          label="Indent guides"
          description="Thin lines that show which pages sit inside which."
          htmlFor="sbs-guides"
          control={
            <Switch
              id="sbs-guides"
              checked={prefs.indentGuides}
              onCheckedChange={(indentGuides) => updateSidebarPrefs({ indentGuides })}
            />
          }
        />
        <SettingsRow
          label="Open on hover when closed"
          description="Point at the left edge to peek at a closed sidebar."
          htmlFor="sbs-peek"
          control={
            <Switch
              id="sbs-peek"
              checked={prefs.peekOnHover}
              onCheckedChange={(peekOnHover) => updateSidebarPrefs({ peekOnHover })}
            />
          }
        />
      </SettingsSection>

      <SettingsSection
        title="Start collapsed"
        description="Sections that stay folded until you open them."
      >
        <div className="flex flex-wrap gap-2 py-2">
          {SIDEBAR_SECTION_IDS.map((id) => {
            const on = prefs.collapsedByDefault.includes(id);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                onClick={() => toggleCollapsed(id, !on)}
                className={cn(
                  "easel-hover easel-press flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium outline-none focus-visible:shadow-[var(--shadow-focus)]",
                  on
                    ? "bg-[var(--accent-bg)] text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent)]"
                    : "text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-hover)]",
                )}
              >
                {SIDEBAR_ITEMS[id].label}
              </button>
            );
          })}
        </div>
      </SettingsSection>

      <HiddenTeamspaces hidden={prefs.hiddenTeamspaces} />
    </SettingsPage>
  );
}

function PresetEditor({
  preset,
  active,
  onChange,
  onActivate,
  onDuplicate,
  onDelete,
  onEditInSidebar,
}: {
  preset: SidebarPreset;
  active: boolean;
  onChange: (patch: Partial<SidebarPreset>) => void;
  onActivate: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  onEditInSidebar: () => void;
}) {
  const [name, setName] = useState(preset.name);
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-3 flex items-center gap-2">
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="Layout icon"
              className="easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] data-[state=open]:bg-[var(--bg-hover)]"
            >
              <PresetIcon icon={preset.icon} name={preset.name} size={16} />
            </button>
          </MenuTrigger>
          <MenuContent className="w-auto min-w-0">
            <div className="grid grid-cols-4 gap-1 p-1">
              {(Object.keys(PRESET_ICONS) as PresetIconName[]).map((icon) => (
                <MenuItem
                  key={icon}
                  aria-label={icon}
                  onSelect={() => onChange({ icon })}
                  className={cn(
                    "h-8 w-8 justify-center px-0",
                    preset.icon === icon && "bg-[var(--bg-active)]",
                  )}
                >
                  <PresetIcon icon={icon} name={preset.name} size={16} />
                </MenuItem>
              ))}
            </div>
          </MenuContent>
        </Menu>
        <Input
          value={name}
          maxLength={40}
          aria-label="Layout name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            const next = name.trim();
            if (next && next !== preset.name) onChange({ name: next });
            else setName(preset.name);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          className="max-w-[240px]"
        />
        <span className="flex-1" />
        {active ? (
          <span className="shrink-0 px-1 text-[12px] text-[var(--text-secondary)]">In use</span>
        ) : (
          <Button size="sm" variant="outline" onClick={onActivate}>
            Use this layout
          </Button>
        )}
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="Layout options"
              className={cn(iconButtonClass, "data-[state=open]:bg-[var(--bg-hover)]")}
            >
              <MoreHorizontal size={16} />
            </button>
          </MenuTrigger>
          <MenuContent align="end" className="w-[200px]">
            <MenuItem
              icon={<RotateCcw size={15} />}
              onSelect={() => onChange({ items: defaultItems() })}
            >
              Reset items
            </MenuItem>
            {onDuplicate ? (
              <MenuItem icon={<Plus size={15} />} onSelect={onDuplicate}>
                Duplicate layout
              </MenuItem>
            ) : null}
            {onDelete ? (
              <>
                <MenuSeparator />
                <MenuItem icon={<Trash2 size={15} />} destructive onSelect={onDelete}>
                  Delete layout
                </MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
      </div>
      <div className="flex items-center gap-3 rounded-[8px] bg-[var(--bg-sidebar)] px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
        <p className="min-w-0 flex-1 text-[13px] leading-5 text-[var(--text-secondary)]">
          {(() => {
            const count = preset.items.filter((i) => i.visible).length;
            return `${count} ${count === 1 ? "item" : "items"}. Add, remove and reorder shortcuts and sections right in the sidebar.`;
          })()}
        </p>
        <Button size="sm" variant="outline" onClick={onEditInSidebar}>
          Edit in sidebar
        </Button>
      </div>
    </div>
  );
}

function HiddenTeamspaces({ hidden }: { hidden: string[] }) {
  const [teamspaces, setTeamspaces] = useState<
    { id: string; name: string; icon: string | null; settings?: { color: any } }[] | null
  >(null);

  useEffect(() => {
    if (!hidden.length || teamspaces) return;
    apiGet<{ teamspaces: { id: string; name: string; icon: string | null }[] }>("/api/teamspaces")
      .then((r) => setTeamspaces(r.teamspaces))
      .catch(() => setTeamspaces([]));
  }, [hidden.length, teamspaces]);

  const rows = (teamspaces ?? []).filter((ts) => hidden.includes(ts.id));
  if (!rows.length) return null;
  return (
    <SettingsSection
      title="Hidden teamspaces"
      description="You are still a member; they are just out of your sidebar."
    >
      {rows.map((ts) => (
        <SettingsRow
          key={ts.id}
          label={
            <span className="flex min-w-0 items-center gap-2">
              <TeamspaceTile name={ts.name} icon={ts.icon} color={ts.settings?.color} size={20} />
              <span className="truncate">{ts.name}</span>
            </span>
          }
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                updateSidebarPrefs((prev) => ({
                  hiddenTeamspaces: prev.hiddenTeamspaces.filter((id) => id !== ts.id),
                }))
              }
            >
              Show in sidebar
            </Button>
          }
        />
      ))}
    </SettingsSection>
  );
}
