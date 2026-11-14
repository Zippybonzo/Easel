"use client";

import { openDatabaseTemplates } from "../templates/database-picker";
import type { useToast } from "../toast";

type Notify = ReturnType<typeof useToast>["toast"];

export type DatabaseParent = {
  parentType: "teamspace" | "page" | "workspace_private";
  parentId: string | null;
};

/**
 * "New database" answers one way everywhere: a blank table, made at once and opened. Templates
 * stay one click away: this toast offers them, and picking one replaces the table if it is
 * still untouched (the blank one goes to Trash, so nothing is lost either way).
 */
export function offerDatabaseTemplates(toast: Notify, databaseId: string, parent: DatabaseParent) {
  toast("New database", {
    duration: 8000,
    action: {
      label: "Use a template",
      onClick: () => openDatabaseTemplates({ ...parent, replaces: databaseId }),
    },
  });
}
