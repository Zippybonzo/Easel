"use client";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/ui/context-menu";
import { Icon } from "@/ui/icon";
import {
  ArrowDown,
  ArrowUp,
  CopyPlus,
  CornerUpRight,
  ExternalLink,
  Link2,
  Lock,
  Maximize,
  Maximize2,
  PanelRight,
  SquarePen,
  Trash2,
} from "@/ui/icons";
import dynamic from "next/dynamic";
import { type ReactElement, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PropertyDTO, RowDTO } from "../types";
import { BulkPropertyEditor } from "./bulk-editor";
import { bulkEditable } from "./bulk-values";
import { useDatabase } from "./context";
import { propertyIcons } from "./layout-meta";
import { RestrictRowsDialog } from "./restrict-rows";
import { type RowAction, menuTargets, wantsNativeMenu } from "./row-operations";
import { useRowActions } from "./use-row-actions";

const MoveToDialog = dynamic(() => import("@/ui/app/move-to").then((m) => m.MoveToDialog), {
  ssr: false,
});

// Long enough for the menu's exit animation, after which it hands focus back;
// a picker opened before that would see the focus leave and close itself.
const AFTER_MENU_MS = 120;

type Point = { x: number; y: number };

/** Moving the row one place in its view's manual order, without dragging it. */
export type RowReorder = {
  canMove: (dir: -1 | 1) => boolean;
  move: (dir: -1 | 1) => void;
};

/**
 * The right-click menu for one page in a database, shared by every view that
 * draws individual rows. It wraps the row's own element (`asChild`, so no extra
 * DOM) and only mounts its items while open, which keeps long lists cheap.
 * When the row is part of a multi-row selection it acts on the whole selection.
 */
export function RowContextMenu({
  rowId,
  children,
  getSelection,
  onChanged,
  native,
  longPress = true,
  reorder,
  onClosed,
}: {
  rowId: string;
  /** The element that represents the row. It must forward its ref and props. */
  children: ReactElement;
  /** The view's selected row ids; read when the menu opens. */
  getSelection?: () => readonly string[];
  /** Runs once rows were duplicated, deleted or moved, so the view can tidy its own state. */
  onChanged?: (ids: string[], action: RowAction) => void;
  /** Leave the browser's own menu alone, for example while a cell editor is open. */
  native?: boolean;
  /** Open on a touch long-press. Turn off where a press already starts a drag. */
  longPress?: boolean;
  /** Adds Move up and Move down, the alternative to dragging the row. */
  reorder?: RowReorder;
  /** The menu closed; lets the view take focus back when the menu was opened from a key. */
  onClosed?: () => void;
}) {
  const [targets, setTargets] = useState<string[]>([rowId]);
  const [editing, setEditing] = useState<{ property: PropertyDTO; ids: string[] } | null>(null);
  const [moving, setMoving] = useState<string[] | null>(null);
  const [restricting, setRestricting] = useState<string[] | null>(null);
  const point = useRef<Point>({ x: 0, y: 0 });

  return (
    <>
      <ContextMenu
        onOpenChange={(open) => {
          if (open) setTargets(menuTargets(rowId, getSelection?.()));
        }}
      >
        <ContextMenuTrigger
          asChild
          onContextMenuCapture={(e) => {
            // Stopping the event before it bubbles keeps this menu (and any menu
            // around the database, such as the editor's) from claiming it, and
            // leaves the default action alone so the browser shows its own.
            // Anything rendered in a portal by the row, like a property picker,
            // reaches here through the React tree but is not part of the row.
            const inside = e.currentTarget.contains(e.target as Node);
            if (native || !inside || wantsNativeMenu(e.target as Element)) e.stopPropagation();
            else point.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerDown={
            longPress
              ? undefined
              : (e) => {
                  if (e.pointerType !== "mouse") e.preventDefault();
                }
          }
        >
          {children}
        </ContextMenuTrigger>
        <ContextMenuContent
          onCloseAutoFocus={
            onClosed
              ? (event) => {
                  event.preventDefault();
                  onClosed();
                }
              : undefined
          }
        >
          <RowMenuItems
            rowId={rowId}
            targets={targets}
            reorder={reorder}
            onChanged={onChanged}
            onEdit={(property, ids) =>
              setTimeout(() => setEditing({ property, ids }), AFTER_MENU_MS)
            }
            onMove={(ids) => setMoving(ids)}
            onRestrict={(ids) => setTimeout(() => setRestricting(ids), AFTER_MENU_MS)}
          />
        </ContextMenuContent>
      </ContextMenu>
      {editing ? (
        <RowEditor
          property={editing.property}
          ids={editing.ids}
          at={point.current}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {restricting ? (
        <RestrictRowsDialog
          ids={restricting}
          open
          onOpenChange={(open) => !open && setRestricting(null)}
        />
      ) : null}
      {moving ? (
        <MoveRows
          ids={moving}
          onClose={() => setMoving(null)}
          onMoved={(moved) => onChanged?.(moved, "move")}
        />
      ) : null}
    </>
  );
}

function MoveRows({
  ids,
  onClose,
  onMoved,
}: {
  ids: string[];
  onClose: () => void;
  onMoved: (ids: string[]) => void;
}) {
  const { reloadRows } = useDatabase();
  return (
    <MoveToDialog
      pageIds={ids}
      open
      onOpenChange={(open) => !open && onClose()}
      onMoved={(moved) => {
        onMoved(moved);
        void reloadRows();
      }}
    />
  );
}

function RowEditor({
  property,
  ids,
  at,
  onClose,
}: {
  property: PropertyDTO;
  ids: string[];
  at: Point;
  onClose: () => void;
}) {
  const { rowById, writeCells } = useDatabase();
  const rows = ids.map(rowById).filter((row): row is RowDTO => !!row);
  return createPortal(
    <BulkPropertyEditor
      property={property}
      rows={rows}
      onApply={(patches) => void writeCells(patches).catch(() => {})}
      onClose={onClose}
      style={{ position: "fixed", left: at.x, top: at.y, width: 1, height: 1 }}
    />,
    document.body,
  );
}

function RowMenuItems({
  rowId,
  targets,
  reorder,
  onChanged,
  onEdit,
  onMove,
  onRestrict,
}: {
  rowId: string;
  targets: string[];
  reorder?: RowReorder;
  onChanged?: (ids: string[], action: RowAction) => void;
  onEdit: (property: PropertyDTO, ids: string[]) => void;
  onMove: (ids: string[]) => void;
  onRestrict: (ids: string[]) => void;
}) {
  const { database, readOnly, openRow } = useDatabase();
  const actions = useRowActions();
  // A read-only viewer can select rows but has nothing to do with the selection.
  const ids = readOnly ? [rowId] : targets;
  const many = ids.length > 1;
  const editable = readOnly ? [] : database.properties.filter(bulkEditable);

  return (
    <>
      {many ? (
        <ContextMenuLabel>{ids.length} rows selected</ContextMenuLabel>
      ) : (
        <>
          <ContextMenuItem icon={<Maximize2 size={15} />} onSelect={() => openRow(rowId)}>
            Open
          </ContextMenuItem>
          <ContextMenuItem
            icon={<ExternalLink size={15} />}
            onSelect={() => actions.openInTabs([rowId])}
          >
            Open in new tab
          </ContextMenuItem>
          <ContextMenuItem icon={<PanelRight size={15} />} onSelect={() => openRow(rowId, "side")}>
            Open in side peek
          </ContextMenuItem>
          <ContextMenuItem icon={<Maximize size={15} />} onSelect={() => openRow(rowId, "center")}>
            Open in center peek
          </ContextMenuItem>
        </>
      )}
      {many ? (
        <ContextMenuItem icon={<ExternalLink size={15} />} onSelect={() => actions.openInTabs(ids)}>
          Open in new tabs
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem icon={<Link2 size={15} />} onSelect={() => void actions.copyLinks(ids)}>
        {many ? "Copy links" : "Copy link"}
      </ContextMenuItem>
      {readOnly ? null : <ContextMenuSeparator />}
      {editable.length ? (
        <ContextMenuSub>
          <ContextMenuSubTrigger icon={<SquarePen size={15} />}>
            Edit property
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {editable.map((property) => (
              <ContextMenuItem
                key={property.id}
                icon={<Icon name={propertyIcons[property.type] ?? "Square"} size={15} />}
                onSelect={() => onEdit(property, ids)}
              >
                {property.name}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
      ) : null}
      {!readOnly ? (
        <>
          <ContextMenuItem
            icon={<CopyPlus size={15} />}
            onSelect={() =>
              void actions.duplicate(ids).then((done) => done && onChanged?.(ids, "duplicate"))
            }
          >
            {many ? `Duplicate ${ids.length} rows` : "Duplicate"}
          </ContextMenuItem>
          {reorder && !many ? (
            <>
              <ContextMenuItem
                icon={<ArrowUp size={15} />}
                disabled={!reorder.canMove(-1)}
                onSelect={() => reorder.move(-1)}
              >
                Move up
              </ContextMenuItem>
              <ContextMenuItem
                icon={<ArrowDown size={15} />}
                disabled={!reorder.canMove(1)}
                onSelect={() => reorder.move(1)}
              >
                Move down
              </ContextMenuItem>
            </>
          ) : null}
          <ContextMenuItem icon={<CornerUpRight size={15} />} onSelect={() => onMove(ids)}>
            Move to
          </ContextMenuItem>
          <ContextMenuItem icon={<Lock size={15} />} onSelect={() => onRestrict(ids)}>
            {many ? `Restrict access to ${ids.length} rows…` : "Restrict access…"}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            icon={<Trash2 size={15} />}
            destructive
            onSelect={() =>
              void actions.remove(ids).then((done) => done && onChanged?.(ids, "delete"))
            }
          >
            {many ? `Delete ${ids.length} rows` : "Delete"}
          </ContextMenuItem>
        </>
      ) : null}
    </>
  );
}
