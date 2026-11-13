"use client";

import { apiPatch, apiPost } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  Copy,
  Database,
  Link2,
  PanelLeft,
  Pencil,
  Search,
  SlidersHorizontal,
  Trash2,
} from "@/ui/icons";
import {
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import type { ReactNode } from "react";
import { sourceById, sourceTitle } from "../sources";
import type { DatabaseStore } from "../store";
import type { ViewDTO } from "../types";
import { viewLinkPath } from "../view-tabs";
import { type LayoutId, layoutIcons, layoutLabels, layoutOrder } from "./layout-meta";
import { changeViewSource } from "./source-actions";

export function viewUrl(view: ViewDTO, containerId: string, ownerPageId?: string | null) {
  return `${location.origin}${viewLinkPath(view, containerId, ownerPageId)}`;
}

function Labelled({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center justify-between gap-3">
      <span className="shrink-0">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
        {value}
      </span>
    </span>
  );
}

const checked = (on: boolean, label: ReactNode) => (
  <span className="flex items-center justify-between gap-3">
    <span className="truncate">{label}</span>
    {on ? <Check size={14} className="shrink-0 text-[var(--text-secondary)]" /> : null}
  </span>
);

export function ViewMenuContent({
  store,
  view,
  canEdit,
  ownerPageId,
  isLast,
  onMove,
  position = 0,
  count = 1,
  onRename,
  onPickSource,
  onEdit,
  onDelete,
  onManageCalendar,
  onCloseAutoFocus,
}: {
  store: DatabaseStore;
  view: ViewDTO;
  canEdit: boolean;
  ownerPageId?: string | null;
  isLast: boolean;
  /** Moves the view one place along the tabs: the alternative to dragging it. */
  onMove?: (by: -1 | 1) => void;
  position?: number;
  count?: number;
  onRename: () => void;
  onPickSource: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onManageCalendar: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { container, sources, updateView, refresh, setViewId } = store;
  const { toast } = useToast();
  if (!container) return null;
  const source = sourceById(container, view.databaseId);
  const choices = sources.filter((s) => s.accessible);
  const blockOwned = !!view.ownerBlockId;
  const pinned = !!view.options.sidebar;

  const fail = (fallback: string) => (e: unknown) =>
    toast((e as Error).message || fallback, { tone: "error" });

  const setLayout = (layout: LayoutId) => {
    if (layout !== view.layout) void updateView({ layout }, view.id);
  };

  const setSource = async (sourceId: string) => {
    if (sourceId === view.databaseId) return;
    try {
      await changeViewSource(view.id, sourceId);
      await refresh();
    } catch (e) {
      fail("Could not change the data source")(e);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(viewUrl(view, container.pageId, ownerPageId));
      toast("Link to view copied");
    } catch {
      toast("Could not copy the link", { tone: "error" });
    }
  };

  const togglePin = async () => {
    try {
      await apiPatch(`/api/views/${view.id}`, { options: { sidebar: !pinned } });
      await refresh();
      window.dispatchEvent(
        new CustomEvent("easel:sidebar-children", {
          detail: { parentId: container.pageId, expand: !pinned },
        }),
      );
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      toast(pinned ? "Removed from the sidebar" : "Added to the sidebar");
    } catch (e) {
      fail("Could not update the sidebar")(e);
    }
  };

  const duplicate = async () => {
    try {
      const res = await apiPost<{ view: ViewDTO }>(`/api/views/${view.id}/duplicate`);
      await refresh();
      setViewId(res.view.id);
    } catch (e) {
      fail("Could not duplicate the view")(e);
    }
  };

  return (
    <MenuContent
      align="start"
      sideOffset={6}
      className="w-[264px]"
      onCloseAutoFocus={onCloseAutoFocus}
      onContextMenu={(e) => e.preventDefault()}
    >
      {canEdit ? (
        <>
          <MenuItem icon={<Pencil size={15} />} onSelect={onRename}>
            Rename
          </MenuItem>
          <MenuSub>
            <MenuSubTrigger icon={<Icon name={layoutIcons[view.layout] ?? "Table2"} size={15} />}>
              Display as
            </MenuSubTrigger>
            <MenuSubContent className="w-[220px]">
              {layoutOrder.map((layout) => (
                <MenuItem
                  key={layout}
                  icon={<Icon name={layoutIcons[layout]} size={15} />}
                  onSelect={() => setLayout(layout)}
                >
                  {checked(view.layout === layout, layoutLabels[layout])}
                </MenuItem>
              ))}
            </MenuSubContent>
          </MenuSub>
        </>
      ) : null}
      <MenuItem icon={<SlidersHorizontal size={15} />} onSelect={onEdit}>
        Edit view
      </MenuItem>
      {canEdit && view.layout !== "form" && choices.length ? (
        <MenuSub>
          <MenuSubTrigger icon={<Database size={15} />}>
            <Labelled
              label="Source"
              value={
                source ? (
                  <>
                    <PageIcon icon={source.icon} size={14} kind="database" />
                    <span className="max-w-[104px] truncate">{sourceTitle(source)}</span>
                  </>
                ) : null
              }
            />
          </MenuSubTrigger>
          <MenuSubContent className="w-[240px]">
            {choices.map((s) => (
              <MenuItem
                key={s.id}
                icon={<PageIcon icon={s.icon} size={15} kind="database" />}
                onSelect={() => void setSource(s.id)}
              >
                {checked(s.id === view.databaseId, sourceTitle(s))}
              </MenuItem>
            ))}
            {blockOwned ? (
              <>
                <MenuSeparator />
                <MenuItem icon={<Search size={15} />} onSelect={onPickSource}>
                  Another data source…
                </MenuItem>
              </>
            ) : null}
          </MenuSubContent>
        </MenuSub>
      ) : null}
      <MenuSeparator />
      <MenuItem icon={<Link2 size={15} />} onSelect={() => void copyLink()}>
        Copy link to view
      </MenuItem>
      {canEdit && !blockOwned ? (
        <MenuItem icon={<PanelLeft size={15} />} onSelect={() => void togglePin()}>
          {pinned ? "Remove from sidebar" : "Add to sidebar"}
        </MenuItem>
      ) : null}
      {view.layout === "calendar" ? (
        <MenuItem icon={<CalendarDays size={15} />} onSelect={onManageCalendar}>
          Manage in Calendar
        </MenuItem>
      ) : null}
      {canEdit ? (
        <>
          <MenuSeparator />
          {onMove ? (
            <>
              <MenuItem
                icon={<ArrowLeft size={15} />}
                disabled={position <= 0}
                onSelect={() => onMove(-1)}
              >
                Move left
              </MenuItem>
              <MenuItem
                icon={<ArrowRight size={15} />}
                disabled={position >= count - 1}
                onSelect={() => onMove(1)}
              >
                Move right
              </MenuItem>
            </>
          ) : null}
          <MenuItem icon={<Copy size={15} />} onSelect={() => void duplicate()}>
            Duplicate view
          </MenuItem>
          <MenuItem icon={<Trash2 size={15} />} destructive disabled={isLast} onSelect={onDelete}>
            Delete view
          </MenuItem>
        </>
      ) : null}
    </MenuContent>
  );
}
