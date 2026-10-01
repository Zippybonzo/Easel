"use client";

import { cn } from "@/lib/cn";
import { ApiError } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { Switch } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { AlertTriangle, Trash2, Zap } from "lucide-react";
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
  "easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]";

export function AutomationsButton({ databaseId }: { databaseId: string }) {
  const { database } = useDatabase();
  const { toast } = useToast();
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
    if (!confirm(`Delete the automation “${automation.name}”?`)) return;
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
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Automations"
            className={cn(
              toolbarIconClass,
              active > 0 && "w-auto gap-1 px-1.5 text-[var(--accent)]",
            )}
          >
            <Zap size={16} />
            {active > 0 ? <span className="text-[13px]">{active}</span> : null}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[440px] p-0">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
            <Zap size={15} className="text-[var(--text-tertiary)]" />
            <span className="flex-1 text-[14px] font-medium">Automations</span>
            {list?.canManage ? (
              <Button size="sm" variant="primary" onClick={startNew}>
                New automation
              </Button>
            ) : null}
          </div>
          <div className="easel-scroll max-h-[420px] overflow-y-auto p-1.5">
            {!list ? (
              <p className="px-2 py-6 text-center text-[13px] text-[var(--text-tertiary)]">
                Loading…
              </p>
            ) : !list.canManage ? (
              <p className="px-2 py-6 text-center text-[13px] text-[var(--text-tertiary)]">
                Only workspace members with full access to this database can manage its automations.
              </p>
            ) : list.automations.length === 0 ? (
              <div className="px-3 py-6 text-center">
                <p className="text-[14px] font-medium">No automations yet</p>
                <p className="mt-1 text-[13px] text-[var(--text-tertiary)]">
                  Set properties, notify people or post to Discord when pages are added or edited,
                  or on a schedule.
                </p>
              </div>
            ) : (
              list.automations.map((automation) => (
                <div
                  key={automation.id}
                  className="group/automation easel-hover flex items-start gap-2 rounded-[10px] px-2 py-2 hover:bg-[var(--bg-hover)]"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      setOpen(false);
                      setEditing({ id: automation.id, draft: draftOf(automation) });
                    }}
                  >
                    <span className="block truncate text-[14px] font-medium">
                      {automation.name}
                    </span>
                    <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                      {describeAutomation(
                        automation.triggers,
                        automation.actions,
                        database.properties,
                      )}
                    </span>
                    <span className="mt-0.5 block text-[12px] text-[var(--text-tertiary)]">
                      {automation.lastRunAt
                        ? `Last ran ${relativeTime(automation.lastRunAt)} · ${automation.runCount.toLocaleString("en-GB")} ${automation.runCount === 1 ? "run" : "runs"}`
                        : "Never run"}
                    </span>
                    {automation.lastError ? (
                      <span className="mt-0.5 flex items-start gap-1 text-[12px] text-[var(--danger)]">
                        <AlertTriangle size={12} className="mt-[3px] shrink-0" />
                        <span className="min-w-0 break-words">{automation.lastError}</span>
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    aria-label="Delete automation"
                    className="easel-hover mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-quaternary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--danger)] focus:opacity-100 group-hover/automation:opacity-100"
                    onClick={() => void remove(automation)}
                  >
                    <Trash2 size={13} />
                  </button>
                  <div className="mt-1.5">
                    <Switch
                      checked={automation.enabled}
                      onCheckedChange={(enabled) => void toggle(automation, enabled)}
                    />
                  </div>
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
