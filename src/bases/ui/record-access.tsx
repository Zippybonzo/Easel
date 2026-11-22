"use client";

import { apiGet, apiPut } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { Lock } from "@/ui/icons";
import { RestrictDialog, type RestrictState } from "@/ui/restrict/restrict-dialog";
import { Tooltip } from "@/ui/tooltip";
import { useState } from "react";
import type { RecordDTO } from "../types";
import { useBase } from "./context";

/**
 * Who can open some records (docs/permissions.md, "Restricted records"): the record panel's
 * lock, the row menu's and the selection bar's "Restrict access", all the same dialog.
 */
export function RestrictRecordsDialog({
  tableId,
  ids,
  open,
  onOpenChange,
  onChanged,
}: {
  tableId: string;
  ids: number[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const { baseId, members } = useBase();
  const { user } = useWorkspace();
  const path = `/api/bases/${baseId}/tables/${tableId}/records/access`;
  return (
    <RestrictDialog
      open={open}
      onOpenChange={onOpenChange}
      count={ids.length}
      noun={{ one: "record", many: "records" }}
      container="base"
      me={{ id: user.id, name: user.name, avatarUrl: user.avatarUrl ?? null }}
      candidates={members.map((m) => ({ id: m.id, name: m.name, avatarUrl: m.avatarUrl }))}
      load={async () =>
        (await apiGet<{ records: RestrictState[] }>(`${path}?ids=${ids.join(",")}`)).records
      }
      onApply={async ({ mode, members: people }) => {
        await apiPut(path, { ids, mode, members: people });
        onChanged();
      }}
    />
  );
}

/** The record panel's lock: shows whether the record is restricted, and changes it. */
export function RecordAccessButton({
  tableId,
  record,
  onChanged,
}: {
  tableId: string;
  record: RecordDTO;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const restricted = record.restricted;
  const label = restricted
    ? restricted.mode === "hidden"
      ? `Only ${restricted.people === 1 ? "1 person" : `${restricted.people} people`} can open this`
      : `Only ${restricted.people === 1 ? "1 person" : `${restricted.people} people`} can edit this`
    : "Restrict access";
  return (
    <>
      <Tooltip label={label}>
        <Button
          size="icon"
          variant="subtle"
          aria-label={label}
          className={restricted ? "text-[var(--accent-text)]" : "text-[var(--text-tertiary)]"}
          onClick={() => setOpen(true)}
        >
          <Lock size={16} />
        </Button>
      </Tooltip>
      {open ? (
        <RestrictRecordsDialog
          tableId={tableId}
          ids={[record.id]}
          open
          onOpenChange={setOpen}
          onChanged={onChanged}
        />
      ) : null}
    </>
  );
}
