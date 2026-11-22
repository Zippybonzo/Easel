"use client";

import { announceSuggestions, suggestChange } from "@/suggestions/client";
import { useToast } from "@/ui/toast";
import { useMemo } from "react";
import { copyText } from "../views/table/dom";
import { useDatabase } from "./context";
import {
  TAB_LIMIT,
  deleteRows,
  duplicateRows,
  restoreRows,
  rowActionMessage,
  rowCountLabel,
  rowHref,
  rowLinks,
} from "./row-operations";

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;

/**
 * Whole-row actions shared by the bulk bar, the row menu and the table's
 * keyboard shortcuts. Deleting and duplicating toast with an Undo.
 */
export function useRowActions() {
  const { database, reloadRows, suggesting } = useDatabase();
  const { toast } = useToast();
  const databaseId = database.pageId;

  return useMemo(() => {
    const restore = async (ids: string[]) => {
      try {
        await restoreRows(ids);
        await reloadRows();
        toast(`Restored ${rowCountLabel(ids.length)}`);
      } catch (e) {
        toast(messageOf(e, `${rowCountLabel(ids.length)} could not be restored`), {
          tone: "error",
        });
      }
    };

    const remove = async (ids: string[]): Promise<boolean> => {
      if (!ids.length) return false;
      // Suggesting: the rows stay, struck through, until an editor accepts their removal.
      if (suggesting) {
        try {
          for (const id of ids) await suggestChange(databaseId, { op: "delete", targetId: id });
          announceSuggestions(databaseId);
          toast(
            ids.length === 1
              ? "Suggested removing this row"
              : `Suggested removing ${rowCountLabel(ids.length)}`,
          );
          return true;
        } catch (e) {
          toast(messageOf(e, "That suggestion could not be saved"), { tone: "error" });
          return false;
        }
      }
      try {
        await deleteRows(databaseId, ids);
      } catch (e) {
        toast(messageOf(e, `${rowCountLabel(ids.length)} could not be deleted`), {
          tone: "error",
        });
        return false;
      }
      await reloadRows().catch(() => {});
      toast(rowActionMessage("delete", ids.length), {
        action: { label: "Undo", onClick: () => void restore(ids) },
      });
      return true;
    };

    const duplicate = async (ids: string[]): Promise<boolean> => {
      if (!ids.length) return false;
      try {
        const res = await duplicateRows(databaseId, ids);
        await reloadRows().catch(() => {});
        const created = (res.rows ?? []).map((row) => row.id);
        toast(
          rowActionMessage("duplicate", ids.length),
          created.length
            ? {
                action: {
                  label: "Undo",
                  onClick: () =>
                    void deleteRows(databaseId, created)
                      .then(() => reloadRows())
                      .catch((e) =>
                        toast(messageOf(e, "That could not be undone"), { tone: "error" }),
                      ),
                },
              }
            : undefined,
        );
        return true;
      } catch (e) {
        toast(messageOf(e, `${rowCountLabel(ids.length)} could not be duplicated`), {
          tone: "error",
        });
        return false;
      }
    };

    const copyLinks = (ids: string[]) =>
      copyText(ids.length === 1 ? rowHref(ids[0]!) : rowLinks(ids)).then(
        () => toast(ids.length === 1 ? "Link copied" : `Copied ${ids.length} links`),
        () => toast("The link could not be copied", { tone: "error" }),
      );

    const openInTabs = (ids: string[]) => {
      for (const id of ids.slice(0, TAB_LIMIT)) window.open(rowHref(id), "_blank", "noopener");
      if (ids.length > TAB_LIMIT) toast(`Opened the first ${TAB_LIMIT} rows in new tabs`);
    };

    return { remove, duplicate, restore, copyLinks, openInTabs, reload: reloadRows };
  }, [databaseId, reloadRows, toast, suggesting]);
}
