"use client";

import { apiGet, apiPost } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import {
  RestrictDialog,
  type RestrictMode,
  type RestrictState,
} from "@/ui/restrict/restrict-dialog";
import { useDatabase } from "./context";

/**
 * Who can open some of this database's rows: the row menu's and the bulk bar's "Restrict
 * access". A row is a page, so this is the same restriction as its Share menu, for many at once.
 */
export function RestrictRowsDialog({
  ids,
  open,
  onOpenChange,
}: {
  ids: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { database, members, reloadRows } = useDatabase();
  const { user } = useWorkspace();
  const path = `/api/databases/${database.pageId}/rows/access`;
  return (
    <RestrictDialog
      open={open}
      onOpenChange={onOpenChange}
      count={ids.length}
      noun={{ one: "row", many: "rows" }}
      container="database"
      me={{ id: user.id, name: user.name, avatarUrl: user.avatarUrl ?? null }}
      candidates={members}
      load={async () =>
        (await apiGet<{ rows: (RestrictState & { id: string })[] }>(`${path}?ids=${ids.join(",")}`))
          .rows
      }
      onApply={async ({ mode, members: people }: { mode: RestrictMode; members: string[] }) => {
        await apiPost(path, { pageIds: ids, mode, members: people });
        await reloadRows().catch(() => {});
      }}
    />
  );
}
