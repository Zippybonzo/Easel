"use client";

import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { ArrowUpRight, ChevronRight, Filter } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { type ReactNode, useState } from "react";
import type { DatabaseStore } from "../store";
import { ChoiceRow, Divider, PanelHeader, SettingRow, ToggleRow } from "./settings-rows";

type Settings = NonNullable<NonNullable<DatabaseStore["view"]>["options"]["subItems"]>;

function Tree({ children, caption }: { children: ReactNode; caption?: ReactNode }) {
  return (
    <div
      aria-hidden
      className="mx-2 mb-2 rounded-[10px] border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2.5 text-[13px] font-medium text-[var(--text-secondary)]"
    >
      {caption}
      {children}
    </div>
  );
}

const Line = ({
  depth,
  open,
  emoji,
  label,
  dim,
}: {
  depth: number;
  open: boolean;
  emoji: string;
  label: string;
  dim?: boolean;
}) => (
  <div
    className={`flex h-[22px] items-center gap-1.5 ${dim ? "opacity-50" : ""}`}
    style={{ paddingLeft: depth * 18 }}
  >
    <ChevronRight size={11} className={open ? "rotate-90" : ""} />
    <span>{emoji}</span>
    <span>{label}</span>
  </div>
);

function DisplayPreview({ mode }: { mode: "nested" | "flat" }) {
  return (
    <Tree>
      <Line depth={0} open={mode === "nested"} emoji="🐔" label="Parent item" />
      <Line depth={mode === "nested" ? 1 : 0} open={false} emoji="🐣" label="Sub-item" />
      <Line depth={mode === "nested" ? 1 : 0} open={false} emoji="🐣" label="Sub-item" />
    </Tree>
  );
}

function FilterPreview({ filterMode }: { filterMode: "parents" | "all" }) {
  return (
    <Tree
      caption={
        <span className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-[var(--accent-bg)] px-2 py-0.5 text-[12px] text-[var(--accent-text,var(--accent))]">
          <Filter size={11} /> Name: Contains Notion
        </span>
      }
    >
      <Line depth={0} open emoji="🐔" label="Notion 1" />
      <Line depth={1} open={false} emoji="🐣" label="Sub-item" dim={filterMode === "parents"} />
      <Line depth={1} open={false} emoji="🐣" label="Sub-item" dim={filterMode === "parents"} />
      <Line depth={0} open={false} emoji="🐔" label="Notion 2" />
      <Line depth={0} open={false} emoji="🐔" label="Notion 3" />
    </Tree>
  );
}

export function SubItemsPanel({
  store,
  onBack,
  onClose,
  onAdvanced,
}: {
  store: DatabaseStore;
  onBack: () => void;
  onClose: () => void;
  onAdvanced: () => void;
}) {
  const { database, view, updateView, refresh } = store;
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!database || !view) return null;
  const settings = view.options.subItems ?? null;
  const exists =
    !!settings && database.properties.some((p) => p.id === settings.relationPropertyId);

  const turnOn = async () => {
    setBusy(true);
    try {
      const made = await apiPost<{ subItemPropertyId: string; parentPropertyId: string }>(
        `/api/databases/${database.pageId}/sub-items`,
      );
      await refresh();
      // Nesting already shows them, so the two columns start hidden in this view.
      const shown = (view.visibleProperties ?? database.properties.map((p) => p.id)).filter(
        (id) => id !== made.subItemPropertyId && id !== made.parentPropertyId,
      );
      await updateView({
        visibleProperties: shown,
        options: {
          subItems: {
            relationPropertyId: made.subItemPropertyId,
            mode: "nested",
            filterMode: "all",
          },
        },
      });
    } catch (e) {
      toast((e as Error).message || "Could not turn on sub-items", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const set = (patch: Partial<Settings>) =>
    updateView({ options: { subItems: { ...(settings as Settings), ...patch } } });

  if (!exists)
    return (
      <div className="flex flex-col">
        <PanelHeader title="Sub-items" onBack={onBack} onClose={onClose} />
        <DisplayPreview mode="nested" />
        <p className="px-3 pb-3 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
          Break big tasks down. Sub-items nest under their parent and fold away, and each one is a
          page of its own. This adds a “Parent item” and a “Sub-item” property.
        </p>
        <div className="px-2 pb-2">
          <Button variant="primary" className="w-full" loading={busy} onClick={turnOn}>
            Turn on sub-items
          </Button>
        </div>
      </div>
    );

  const mode = settings.mode ?? "nested";
  const filterMode = settings.filterMode ?? "all";
  return (
    <div className="flex flex-col">
      <PanelHeader title="Sub-items" onBack={onBack} onClose={onClose} />
      <div className="px-2 pb-1 pt-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
        Display options
      </div>
      <DisplayPreview mode={mode} />
      <ChoiceRow
        label="Show"
        value={mode}
        options={[
          { value: "nested", label: "Nested in toggle" },
          { value: "flat", label: "Flattened" },
        ]}
        onChange={(next) => void set({ mode: next })}
      />
      {mode === "nested" ? (
        <>
          <div className="px-2 pb-1 pt-2 text-[12px] font-medium text-[var(--text-secondary)]">
            Filter options
          </div>
          <FilterPreview filterMode={filterMode} />
          <p className="px-3 pb-1.5 text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {filterMode === "parents"
              ? "Any parents that match the filters will show up, with their sub-items nested."
              : "Every row that matches the filters shows up. A sub-item whose parent is filtered out shows on its own."}
          </p>
          <ChoiceRow
            label="Filter"
            value={filterMode}
            options={[
              { value: "parents", label: "Parents only" },
              { value: "all", label: "Parents & sub-items" },
            ]}
            onChange={(next) => void set({ filterMode: next })}
          />
        </>
      ) : null}
      <Divider />
      <SettingRow
        icon={<ArrowUpRight size={15} />}
        label="Advanced settings"
        panel="sub-items-advanced"
        onClick={onAdvanced}
      />
      <SettingRow
        label="Turn off sub-items"
        chevron={false}
        destructive
        onClick={() => void updateView({ options: { subItems: null } })}
      />
    </div>
  );
}

export function SubItemsAdvancedPanel({
  store,
  onBack,
  onClose,
}: {
  store: DatabaseStore;
  onBack: () => void;
  onClose: () => void;
}) {
  const { database, view, updateView } = store;
  if (!database || !view?.options.subItems) return null;
  const settings = view.options.subItems;
  const relations = database.properties.filter(
    (p) => p.type === "relation" && p.config?.targetDatabaseId === database.pageId,
  );
  return (
    <div className="flex flex-col">
      <PanelHeader title="Advanced settings" onBack={onBack} onClose={onClose} />
      <DisplayPreview mode={settings.mode ?? "nested"} />
      <p className="px-3 pb-2 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
        Choose the relation property that represents the sub-items. We use “Sub-item” as our
        default.
      </p>
      <ChoiceRow
        icon={<ArrowUpRight size={15} />}
        label="Property"
        value={settings.relationPropertyId}
        options={relations.map((p) => ({ value: p.id, label: p.name }))}
        onChange={(next) =>
          void updateView({ options: { subItems: { ...settings, relationPropertyId: next } } })
        }
      />
      <ToggleRow
        label="Show nesting toggle on title"
        checked={!!settings.toggleOnTitle}
        onChange={(v) =>
          void updateView({ options: { subItems: { ...settings, toggleOnTitle: v } } })
        }
      />
    </div>
  );
}
