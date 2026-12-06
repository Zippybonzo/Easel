"use client";

import { Select } from "@/ui/inputs";
import { useEffect, useState } from "react";
import type { Action } from "../automations/api";
import { type SavedOperationDTO, listOperations, openDataOps } from "./api";

export function RunOperationAction({
  databaseId,
  action,
  onChange,
}: {
  databaseId: string;
  action: Extract<Action, { type: "run_operation" }>;
  onChange: (next: Extract<Action, { type: "run_operation" }>) => void;
}) {
  const [operations, setOperations] = useState<SavedOperationDTO[] | null>(null);

  useEffect(() => {
    listOperations(databaseId)
      .then((r) => setOperations(r.operations))
      .catch(() => setOperations([]));
  }, [databaseId]);

  if (operations && !operations.length)
    return (
      <p className="text-[13px] text-[var(--text-secondary)]">
        No saved operations yet.{" "}
        <button
          type="button"
          className="rounded-[4px] text-[var(--accent-text)] hover:underline"
          onClick={() => openDataOps({ databaseId, mode: "link" })}
        >
          Build one
        </button>{" "}
        from the view settings, then save it.
      </p>
    );

  return (
    <div className="flex flex-col gap-1.5">
      <Select
        className="h-8 w-full min-w-0 justify-between overflow-hidden bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)]"
        value={action.operationId}
        placeholder={operations ? "Choose a saved operation" : "Loading…"}
        onValueChange={(operationId) => onChange({ ...action, operationId })}
        options={(operations ?? []).map((o) => ({ value: o.id, label: o.name }))}
      />
      <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
        Runs on the page that started the automation, with your access.
      </p>
    </div>
  );
}
