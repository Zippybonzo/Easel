"use client";

import { useAi } from "@/ai/context";
import { addGhosts, arriveRows, useGhosts } from "@/database/ai-activity";
import { DescribeRecords } from "@/ui/ai/describe-records";
import { AiMark } from "@/ui/ai/mark";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import type { BaseTable } from "../types";
import { useBase } from "./context";

/**
 * “Describe” in a table's toolbar: say what to add and the table's records are proposed, checked
 * against its fields, and created on confirmation. Only for people who can edit, and only where
 * the workspace has database AI on. The grid picks the new records up through the base's data
 * version, the same way it does after an import or a query.
 */
export function DescribeRecordsButton({
  table,
  className,
}: {
  table: BaseTable;
  className?: string;
}) {
  const ai = useAi();
  const { baseId, canEdit, bumpData } = useBase();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const ghosts = useGhosts(`base:${table.id}`);
  if (!canEdit || !ai.can("autofill")) return null;

  // While the queue writes them, the button says so; they drop into the grid when they land.
  if (ghosts.length) {
    const total = ghosts.reduce((n, g) => n + g.count, 0);
    return (
      <span className={`${className ?? ""} ai-writing-rows`} role="status">
        <AiMark size={14} working />
        <span className="ai-shimmer">
          Writing {ghosts.length === 1 ? ghosts[0]!.label : `${total} records`}…
        </span>
      </span>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={className} title="Add records from a description">
          <AiMark size={14} /> Describe
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(520px,calc(100vw-24px))] p-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DescribeRecords
          target={{ baseId, tableId: table.id }}
          placeholder="Describe the records to add, like “three deals for Acme, one closing Friday”, or paste rough notes"
          onClose={() => setOpen(false)}
          onCreated={(result) => {
            setOpen(false);
            if (result.queued && result.requestId) {
              const n = result.queued;
              addGhosts(
                `base:${table.id}`,
                result.requestId,
                n,
                `${n} ${n === 1 ? result.nouns.one : result.nouns.many}`,
              );
              return;
            }
            const made = `${result.created} ${result.created === 1 ? result.nouns.one : result.nouns.many}`;
            toast(
              result.skipped.length
                ? `Created ${made}. ${result.skipped.length === 1 ? "One was" : `${result.skipped.length} were`} left out.`
                : `Created ${made}`,
            );
            bumpData();
            // They drop into the grid one after another once it has read them in.
            arriveRows(
              `base:${table.id}`,
              result.ids.map((id) => String(id)),
            );
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
