"use client";

import { cn } from "@/lib/cn";
import { Check, ChevronDown } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { type ReactNode, useRef, useState } from "react";
import { sourceTitle } from "../../sources";
import { type DropTarget, MAX_WIDGETS, type WidgetPreset, canAddWidget } from "./config";
import { useDashboard } from "./context";
import { presetGroups, presetMeta } from "./presets";

const COLUMNS = 2;

export function WidgetPicker({
  onPick,
}: { onPick: (preset: WidgetPreset, sourceId: string) => void }) {
  const { sources, defaultSourceId } = useDashboard();
  const choices = sources.filter((s) => s.accessible);
  const [sourceId, setSourceId] = useState(
    choices.find((s) => s.id === defaultSourceId)?.id ?? choices[0]?.id ?? defaultSourceId,
  );
  const chosen = choices.find((s) => s.id === sourceId);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const order = presetGroups.flatMap((g) => g.presets);

  const move = (from: number, delta: number) => {
    const next = Math.max(0, Math.min(order.length - 1, from + delta));
    refs.current[next]?.focus();
  };

  return (
    <div className="flex flex-col">
      <div className="flex h-[32px] items-center justify-between gap-2 px-2">
        <span className="text-[12px] font-medium text-[var(--text-tertiary)]">Add a widget</span>
        {choices.length > 1 ? (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`Data source: ${chosen ? sourceTitle(chosen) : "none"}`}
                className="easel-hover flex h-6 min-w-0 max-w-[220px] items-center gap-1.5 rounded-[6px] px-1.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-primary)]"
              >
                <PageIcon icon={chosen?.icon} size={14} kind="database" />
                <span className="truncate">{chosen ? sourceTitle(chosen) : "Data source"}</span>
                <ChevronDown
                  size={14}
                  className="shrink-0 text-[var(--text-tertiary)]"
                  aria-hidden
                />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="w-[240px]">
              {choices.map((s) => (
                <MenuItem
                  key={s.id}
                  icon={<PageIcon icon={s.icon} size={15} kind="database" />}
                  onSelect={() => setSourceId(s.id)}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate">{sourceTitle(s)}</span>
                    {s.id === sourceId ? (
                      <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
                    ) : null}
                  </span>
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        ) : null}
      </div>
      {presetGroups.map((group) => (
        <div key={group.label} className="flex flex-col">
          <div className="flex h-[26px] items-center px-2 pt-1 text-[12px] font-medium text-[var(--text-secondary)]">
            {group.label}
          </div>
          <div role="listbox" aria-label={group.label} className="grid grid-cols-2 gap-0.5">
            {group.presets.map((preset) => {
              const index = order.indexOf(preset);
              const meta = presetMeta[preset];
              return (
                <button
                  key={preset}
                  ref={(node) => {
                    refs.current[index] = node;
                  }}
                  type="button"
                  role="option"
                  aria-selected={false}
                  autoFocus={index === 0}
                  data-preset={preset}
                  onClick={() => onPick(preset, sourceId)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight") move(index, 1);
                    else if (e.key === "ArrowLeft") move(index, -1);
                    else if (e.key === "ArrowDown") move(index, COLUMNS);
                    else if (e.key === "ArrowUp") move(index, -COLUMNS);
                    else return;
                    e.preventDefault();
                  }}
                  className="easel-hover group/preset flex min-w-0 items-start gap-2.5 rounded-[6px] px-2 py-1.5 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
                >
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--bg-primary)] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border-strong)]">
                    {meta.icon(16)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] leading-[20px] text-[var(--text-primary)]">
                      {meta.label}
                    </span>
                    <span className="line-clamp-2 block text-[12px] leading-[16px] text-[var(--text-secondary)]">
                      {meta.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A trigger that opens the widget picker and drops the chosen widget at `target`. */
export function AddWidget({
  target,
  children,
  align = "start",
  side,
}: {
  target: DropTarget;
  children: ReactNode;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
}) {
  const api = useDashboard();
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  const full = !canAddWidget(api.config);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={full}>
        {children}
      </PopoverTrigger>
      <PopoverContent
        align={align}
        side={side}
        className="w-[460px] max-w-[calc(100vw-24px)] p-1.5"
        onCloseAutoFocus={(e) => {
          // The new widget's settings open next; handing focus back to this trigger
          // would count as a focus outside them and close them straight away.
          if (!picked.current) return;
          picked.current = false;
          e.preventDefault();
        }}
      >
        <WidgetPicker
          onPick={(preset, sourceId) => {
            picked.current = true;
            setOpen(false);
            api.addWidget(preset, target, sourceId);
          }}
        />
        <p className="px-2 pb-1 pt-2 text-[12px] leading-[16px] text-[var(--text-tertiary)]">
          A dashboard holds up to {MAX_WIDGETS} widgets, four to a row.
        </p>
      </PopoverContent>
    </Popover>
  );
}
