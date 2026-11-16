"use client";

import { cn } from "@/lib/cn";
import { ApiError } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { EmptyState } from "@/ui/empty-state";
import { AlertTriangle, Trash2, Zap } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useCallback, useEffect, useState } from "react";
import { useDatabase } from "../context";
import {
  type AutomationDTO,
  type AutomationDraft,
  type AutomationList,
  deleteAutomation,
  draftOf,
  emptyDraft,
  listAutomations,
  setAutomationEnabled,
} from "./api";
import { AutomationEditor } from "./automation-editor";
import { describeAutomation } from "./summary";

const toolbarIconClass =
  "easel-hover easel-press flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]";

export function AutomationsButton({ databaseId }: { databaseId: string }) {
  const { database } = useDatabase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<AutomationList | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: AutomationDraft } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      setList(await listAutomations(databaseId));
    } catch (e) {
      setList({ canManage: false, automations: [], workspaceWebhook: false });
      toast(e instanceof ApiError ? e.message : "Could not load automations", { tone: "error" });
    }
  }, [databaseId, toast]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const active = list?.automations.filter((a) => a.enabled).length ?? 0;

  const toggle = async (automation: AutomationDTO, enabled: boolean) => {
    setList((prev) =>
      prev
        ? {
            ...prev,
            automations: prev.automations.map((a) =>
              a.id === automation.id ? { ...a, enabled } : a,
            ),
          }
        : prev,
    );
    try {
      await setAutomationEnabled(databaseId, automation.id, enabled);
      await load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not update the automation", {
        tone: "error",
      });
      await load();
    }
  };

  const remove = async (automation: AutomationDTO) => {
    if (
      !(await confirm({
        title: `Delete the automation “${automation.name || "Untitled automation"}”?`,
        description: "It stops running straight away. Changes it already made are kept.",
        confirmLabel: "Delete automation",
      }))
    )
      return;
    try {
      await deleteAutomation(databaseId, automation.id);
      await load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not delete the automation", {
        tone: "error",
      });
    }
  };

  const startNew = () => {
    setOpen(false);
    setEditing({ id: null, draft: emptyDraft() });
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip
          label={active > 0 ? `Automations · ${active} active` : "Automations"}
          disabled={open}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={active > 0 ? `Automations, ${active} active` : "Automations"}
              className={cn(
                toolbarIconClass,
                active > 0 &&
                  "w-auto gap-1 px-1.5 text-[var(--accent-text)] hover:text-[var(--accent-text)] data-[state=open]:text-[var(--accent-text)]",
              )}
            >
              <Zap size={16} />
              {active > 0 ? (
                <span className="text-[13px] font-medium tabular-nums">{active}</span>
              ) : null}
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent align="end" className="w-[440px] p-0">
          <div className="flex min-h-[44px] items-center gap-2 border-b border-[var(--border)] px-3 py-2">
            <Zap size={15} className="shrink-0 text-[var(--text-tertiary)]" />
            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">Automations</span>
            {list?.canManage ? (
              <Button size="sm" variant="primary" onClick={startNew}>
                New automation
              </Button>
            ) : null}
          </div>
          <div className="easel-scroll max-h-[420px] overflow-y-auto p-1">
            {!list ? (
              <div className="flex flex-col gap-2.5 px-2 py-2.5" aria-busy aria-label="Loading">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-64" />
                <Skeleton className="h-3 w-28" />
              </div>
            ) : !list.canManage ? (
              <p className="px-3 py-6 text-center text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
                Only workspace members with full access to this database can manage its automations.
              </p>
            ) : list.automations.length === 0 ? (
              <EmptyState
                compact
                className="py-6"
                icon={<Zap size={16} />}
                title="No automations yet"
                description="Set properties, notify people or post to Discord when pages are added or edited, or on a schedule."
              />
            ) : (
              list.automations.map((automation) => (
                <div
                  key={automation.id}
                  className="group/automation easel-hover flex items-start gap-2 rounded-[6px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded-[4px] text-left"
                    onClick={() => {
                      setOpen(false);
                      setEditing({ id: automation.id, draft: draftOf(automation) });
                    }}
                  >
                    <span
                      className={cn(
                        "block truncate text-[14px] font-medium leading-[20px]",
                        !automation.enabled && "text-[var(--text-secondary)]",
                      )}
                    >
                      {automation.name || "Untitled automation"}
                    </span>
                    <span className="block truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                      {describeAutomation(
                        automation.triggers,
                        automation.actions,
                        database.properties,
                      )}
                    </span>
                    <span className="mt-0.5 block text-[12px] tabular-nums leading-[16px] text-[var(--text-tertiary)]">
                      {automation.lastRunAt
                        ? `Last ran ${relativeTime(automation.lastRunAt)} · ${automation.runCount.toLocaleString("en-GB")} ${automation.runCount === 1 ? "run" : "runs"}`
                        : "Never run"}
                    </span>
                    {automation.lastError ? (
                      <span className="mt-0.5 flex items-start gap-1 text-[12px] leading-[16px] text-[var(--danger-text)]">
                        <AlertTriangle size={14} className="mt-px shrink-0" />
                        <span className="min-w-0 break-words">{automation.lastError}</span>
                      </span>
                    ) : null}
                  </button>
                  <Tooltip label="Delete">
                    <button
                      type="button"
                      aria-label={`Delete ${automation.name || "automation"}`}
                      className="easel-hover mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--danger)] focus-visible:opacity-100 group-hover/automation:opacity-100 group-focus-within/automation:opacity-100 [@media(pointer:coarse)]:opacity-100"
                      onClick={() => void remove(automation)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </Tooltip>
                  <label className="mt-[9px] flex shrink-0 cursor-pointer">
                    <span className="sr-only">
                      {automation.enabled ? "Turn off" : "Turn on"} {automation.name}
                    </span>
                    <Switch
                      checked={automation.enabled}
                      onCheckedChange={(enabled) => void toggle(automation, enabled)}
                    />
                  </label>
                </div>
              ))
            )}
          </div>
        </PopoverContent>
      </Popover>

      {editing ? (
        <AutomationEditor
          databaseId={databaseId}
          automationId={editing.id}
          initial={editing.draft}
          workspaceWebhook={list?.workspaceWebhook ?? false}
          open
          onOpenChange={(next) => !next && setEditing(null)}
          onSaved={() => void load()}
        />
      ) : null}
    </>
  );
}
