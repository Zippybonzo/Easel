"use client";

import { cn } from "@/lib/cn";
import { Icon } from "@/ui/icon";
import {
  CopyPlus,
  CornerUpRight,
  ExternalLink,
  Link2,
  Lock,
  MoreHorizontal,
  SquareMousePointer,
  SquarePen,
  Trash2,
  X,
} from "@/ui/icons";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { Tooltip } from "@/ui/tooltip";
import dynamic from "next/dynamic";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import type { PropertyDTO, RowDTO } from "../types";
import { BulkPropertyEditor } from "./bulk-editor";
import { type CellPatch, bulkEditable, quickProperties } from "./bulk-values";
import { propertyIcons } from "./layout-meta";
import { RestrictRowsDialog } from "./restrict-rows";
import { useRowActions } from "./use-row-actions";

const MoveToDialog = dynamic(() => import("@/ui/app/move-to").then((m) => m.MoveToDialog), {
  ssr: false,
});

const EXIT_MS = 90;

const barButton =
  "easel-hover flex h-7 shrink-0 items-center gap-1.5 rounded-[4px] px-2 text-[14px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)] data-[open=true]:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]";
const iconButton = cn(barButton, "w-7 justify-center px-0");

type Editing = { property: PropertyDTO; slot: "quick" | "more" };

type BarProps = {
  /** The selected rows, in display order. */
  ids: string[];
  rowById: (id: string) => RowDTO | undefined;
  /** The view's shown properties, which get quick buttons. */
  visible: PropertyDTO[];
  /** Every property, for "Edit property". */
  properties: PropertyDTO[];
  readOnly: boolean;
  onWrite: (patches: CellPatch[]) => void;
  /** Rows were deleted or moved out of the database. */
  onRemoved?: (ids: string[], action: "delete" | "move") => void;
  onClear: () => void;
  onSelectAll?: () => void;
  className?: string;
  style?: CSSProperties;
};

/**
 * The strip that appears above a database view while rows are selected: the
 * count, a button per leading property that opens its own editor for all of
 * them, delete, and everything else under "…". It animates itself out after
 * the selection empties, so callers can always render it.
 */
export function BulkActionBar(props: BarProps) {
  const open = props.ids.length > 0;
  const last = useRef(props.ids);
  if (open) last.current = props.ids;
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = setTimeout(() => setMounted(false), EXIT_MS);
    return () => clearTimeout(timer);
  }, [open]);
  if (!open && !mounted) return null;
  return <Bar {...props} ids={open ? props.ids : last.current} leaving={!open} />;
}

function Bar({
  ids,
  leaving,
  rowById,
  visible,
  properties,
  readOnly,
  onWrite,
  onRemoved,
  onClear,
  onSelectAll,
  className,
  style,
}: BarProps & { leaving: boolean }) {
  const actions = useRowActions();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [moving, setMoving] = useState(false);
  const [restricting, setRestricting] = useState(false);
  const reopenGuard = useRef<string | null>(null);
  const keepMenuFocus = useRef(false);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (leaving) return;
    const tabs = barRef.current
      ?.closest("[data-database-surface]")
      ?.querySelector<HTMLElement>("[data-view-tabs]");
    if (!tabs) return;
    tabs.dataset.covered = "";
    return () => {
      delete tabs.dataset.covered;
    };
  }, [leaving]);

  const editable = useMemo(
    () => (readOnly ? [] : properties.filter(bulkEditable)),
    [properties, readOnly],
  );
  const quick = useMemo(
    () => (readOnly ? [] : quickProperties(visible.filter(bulkEditable))),
    [visible, readOnly],
  );

  useEffect(() => {
    if (leaving) setEditing(null);
  }, [leaving]);

  const remove = () =>
    void actions.remove(ids).then((done) => {
      if (done) onRemoved?.(ids, "delete");
    });

  const editor = (slot: Editing["slot"]) =>
    editing && editing.slot === slot ? (
      <BulkPropertyEditor
        key={editing.property.id}
        property={editing.property}
        rows={ids.map(rowById).filter((row): row is RowDTO => !!row)}
        onApply={onWrite}
        onClose={() => setEditing(null)}
        className="absolute inset-0"
      />
    ) : null;

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={`${ids.length} selected`}
      data-no-marquee
      className={cn(
        "flex h-8 max-w-full items-center rounded-[6px] bg-[var(--bg-primary)] px-1 text-[14px]",
        className,
      )}
      style={{
        boxShadow: "var(--shadow-card)",
        transformOrigin: "left bottom",
        ["--easel-slide-y" as string]: "4px",
        animation: leaving
          ? `easel-pop-out ${EXIT_MS}ms var(--ease-in-out) both`
          : "easel-pop-in var(--dur-pop-in) var(--ease-out) both",
        pointerEvents: leaving ? "none" : undefined,
        ...style,
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <span className="shrink-0 whitespace-nowrap px-1.5 font-medium tabular-nums text-[var(--accent-text)]">
        {ids.length} selected
      </span>
      {quick.length ? (
        <>
          <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-[var(--border-strong)]" />
          {/* One line only: buttons that do not fit wrap onto a clipped second line. */}
          <span className="flex h-7 min-w-0 flex-initial flex-wrap gap-px overflow-hidden">
            {quick.map((property) => {
              const active = editing?.slot === "quick" && editing.property.id === property.id;
              return (
                <span key={property.id} className="relative flex shrink-0">
                  <button
                    type="button"
                    className={barButton}
                    data-open={active}
                    aria-haspopup="dialog"
                    aria-expanded={active}
                    onPointerDown={() => {
                      reopenGuard.current = active ? property.id : null;
                    }}
                    onClick={() => {
                      if (reopenGuard.current === property.id) {
                        reopenGuard.current = null;
                        return;
                      }
                      setEditing({ property, slot: "quick" });
                    }}
                  >
                    <Icon
                      name={propertyIcons[property.type] ?? "Square"}
                      size={15}
                      className="shrink-0 text-[var(--text-tertiary)]"
                    />
                    <span className="max-w-[140px] truncate">{property.name}</span>
                  </button>
                  {active ? editor("quick") : null}
                </span>
              );
            })}
          </span>
        </>
      ) : null}
      {!readOnly ? (
        <Tooltip label="Delete" side="top">
          <button
            type="button"
            className={cn(iconButton, "ml-px hover:text-[var(--danger)]")}
            aria-label={`Delete ${ids.length} selected`}
            onClick={remove}
          >
            <Trash2 size={16} />
          </button>
        </Tooltip>
      ) : null}
      <span className="relative flex shrink-0">
        <Menu>
          <Tooltip label="More actions" side="top">
            <MenuTrigger asChild>
              <button type="button" className={iconButton} aria-label="More actions">
                <MoreHorizontal size={16} />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent
            align="start"
            className="w-[240px]"
            onCloseAutoFocus={(e) => {
              if (!keepMenuFocus.current) return;
              keepMenuFocus.current = false;
              e.preventDefault();
            }}
          >
            <MenuItem icon={<ExternalLink size={15} />} onSelect={() => actions.openInTabs(ids)}>
              {ids.length === 1 ? "Open in new tab" : "Open in new tabs"}
            </MenuItem>
            <MenuItem icon={<Link2 size={15} />} onSelect={() => void actions.copyLinks(ids)}>
              {ids.length === 1 ? "Copy link" : "Copy links"}
            </MenuItem>
            <MenuSeparator />
            {editable.length ? (
              <MenuSub>
                <MenuSubTrigger icon={<SquarePen size={15} />}>Edit property</MenuSubTrigger>
                <MenuSubContent className="w-[220px]">
                  {editable.map((property) => (
                    <MenuItem
                      key={property.id}
                      icon={<Icon name={propertyIcons[property.type] ?? "Square"} size={15} />}
                      onSelect={() => {
                        keepMenuFocus.current = true;
                        setTimeout(() => setEditing({ property, slot: "more" }), 0);
                      }}
                    >
                      {property.name}
                    </MenuItem>
                  ))}
                </MenuSubContent>
              </MenuSub>
            ) : null}
            {!readOnly ? (
              <MenuItem icon={<CopyPlus size={15} />} onSelect={() => void actions.duplicate(ids)}>
                Duplicate
              </MenuItem>
            ) : null}
            {!readOnly ? (
              <MenuItem icon={<CornerUpRight size={15} />} onSelect={() => setMoving(true)}>
                Move to
              </MenuItem>
            ) : null}
            {!readOnly ? (
              <MenuItem
                icon={<Lock size={15} />}
                onSelect={() => {
                  keepMenuFocus.current = true;
                  setTimeout(() => setRestricting(true), 0);
                }}
              >
                Restrict access…
              </MenuItem>
            ) : null}
            <MenuSeparator />
            {onSelectAll ? (
              <MenuItem icon={<SquareMousePointer size={15} />} onSelect={onSelectAll}>
                Select all
              </MenuItem>
            ) : null}
            <MenuItem icon={<X size={15} />} shortcut="Escape" onSelect={onClear}>
              Clear selection
            </MenuItem>
            {!readOnly ? (
              <>
                <MenuSeparator />
                <MenuItem icon={<Trash2 size={15} />} destructive onSelect={remove}>
                  Delete
                </MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
        {editor("more")}
      </span>
      {restricting ? <RestrictRowsDialog ids={ids} open onOpenChange={setRestricting} /> : null}
      {moving ? (
        <MoveToDialog
          pageIds={ids}
          open={moving}
          onOpenChange={setMoving}
          onMoved={(moved) => {
            onRemoved?.(moved, "move");
            void actions.reload();
          }}
        />
      ) : null}
    </div>
  );
}
