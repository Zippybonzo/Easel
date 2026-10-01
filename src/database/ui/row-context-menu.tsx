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
import { useToast } from "@/ui/toast";
import { Copy, ExternalLink, Link2, Maximize2, PanelRight, Trash2 } from "lucide-react";
import { type ReactElement, useState } from "react";
import { copyText } from "../views/table/dom";
import { useDatabase } from "./context";
import {
  type RowAction,
  deleteRows,
  duplicateRows,
  menuTargets,
  rowActionMessage,
  rowCountLabel,
  rowHref,
  wantsNativeMenu,
} from "./row-operations";

/**
 * The right-click menu for one page in a database, shared by every view that
 * draws individual rows. It wraps the row's own element (`asChild`, so no extra
 * DOM) and only mounts its items while open, which keeps long lists cheap.
 */
export function RowContextMenu({
  rowId,
  children,
  getSelection,
  onChanged,
  native,
  longPress = true,
}: {
  rowId: string;
  /** The element that represents the row. It must forward its ref and props. */
  children: ReactElement;
  /** The view's selected row ids; read when the menu opens. */
  getSelection?: () => readonly string[];
  /** Runs once rows were duplicated or deleted, so the view can tidy its own state. */
  onChanged?: (ids: string[], action: RowAction) => void;
  /** Leave the browser's own menu alone, for example while a cell editor is open. */
  native?: boolean;
  /** Open on a touch long-press. Turn off where a press already starts a drag. */
  longPress?: boolean;
}) {
  const [targets, setTargets] = useState<string[]>([rowId]);

  return (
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
      <ContextMenuContent>
        <RowMenuItems rowId={rowId} targets={targets} onChanged={onChanged} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function RowMenuItems({
  rowId,
  targets,
  onChanged,
}: {
  rowId: string;
  targets: string[];
  onChanged?: (ids: string[], action: RowAction) => void;
}) {
  const { database, readOnly, openRow, reloadRows } = useDatabase();
  const { toast } = useToast();
  // A read-only viewer can select rows but has nothing to do with the selection.
  const ids = readOnly ? [rowId] : targets;
  const many = ids.length > 1;

  const run = async (action: RowAction) => {
    try {
      if (action === "duplicate") await duplicateRows(database.pageId, ids);
      else await deleteRows(database.pageId, ids);
      await reloadRows();
      onChanged?.(ids, action);
      toast(rowActionMessage(action, ids.length));
    } catch (e) {
      toast(
        (e as Error).message ||
          `${rowCountLabel(ids.length)} could not be ${action === "duplicate" ? "duplicated" : "deleted"}`,
        { tone: "error" },
      );
    }
  };

  return (
    <>
      {many ? (
        <ContextMenuLabel>{ids.length} rows selected</ContextMenuLabel>
      ) : (
        <>
          <ContextMenuItem icon={<Maximize2 size={15} />} onSelect={() => openRow(rowId)}>
            Open
          </ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger icon={<PanelRight size={15} />}>Open in</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem onSelect={() => openRow(rowId, "side")}>Side peek</ContextMenuItem>
              <ContextMenuItem onSelect={() => openRow(rowId, "center")}>
                Center peek
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => openRow(rowId, "full")}>Full page</ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem
            icon={<ExternalLink size={15} />}
            onSelect={() => window.open(rowHref(rowId), "_blank", "noopener,noreferrer")}
          >
            Open in new tab
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            icon={<Link2 size={15} />}
            onSelect={() =>
              copyText(rowHref(rowId)).then(
                () => toast("Link copied"),
                () => toast("The link could not be copied", { tone: "error" }),
              )
            }
          >
            Copy link
          </ContextMenuItem>
        </>
      )}
      {!readOnly ? (
        <>
          {many ? null : <ContextMenuSeparator />}
          <ContextMenuItem icon={<Copy size={15} />} onSelect={() => void run("duplicate")}>
            {many ? `Duplicate ${ids.length} rows` : "Duplicate"}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            icon={<Trash2 size={15} />}
            destructive
            onSelect={() => void run("delete")}
          >
            {many ? `Delete ${ids.length} rows` : "Delete"}
          </ContextMenuItem>
        </>
      ) : null}
    </>
  );
}
