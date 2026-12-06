"use client";

import { cn } from "@/lib/cn";
import { isMac } from "@/lib/keyboard";
import { type EditMode, useEditMode, useSuggestionsOf } from "@/suggestions/client";
import { Eye, PenLine, Pencil, X } from "@/ui/icons";
import { MenuRadioGroup, MenuRadioItem, MenuSub, MenuSubContent, MenuSubTrigger } from "@/ui/menu";
import { Tooltip } from "@/ui/tooltip";
import { useEffect } from "react";

/**
 * Editing, Suggesting or Viewing, as in a shared document (docs/suggestions.md). Picked from the
 * page's ••• menu; while Suggesting, a small badge in the topbar says so and leaves it in one
 * click. Someone who can only comment starts in Suggesting, where the page lets them.
 */

export const EDIT_MODE_KEYS: Record<EditMode, string> = {
  editing: "Mod+Alt+Shift+Z",
  suggesting: "Mod+Alt+Shift+X",
  viewing: "Mod+Alt+Shift+C",
};

const MODES: { mode: EditMode; label: string; description: string; icon: typeof Pencil }[] = [
  { mode: "editing", label: "Editing", description: "Change it directly", icon: Pencil },
  {
    mode: "suggesting",
    label: "Suggesting",
    description: "Edits become suggestions",
    icon: PenLine,
  },
  { mode: "viewing", label: "Viewing", description: "Read without changing", icon: Eye },
];

function useModes(pageId: string, canEdit: boolean) {
  const { payload } = useSuggestionsOf(pageId);
  // Anyone who can edit can suggest, so editors get the choice before (or without) the page's
  // suggestions loading; someone who can only comment waits to hear the page allows it.
  const canSuggest = payload ? payload.rights.suggest : canEdit;
  const [mode, setMode] = useEditMode(pageId, { edit: canEdit, suggest: canSuggest });
  const available = MODES.filter(
    (m) => m.mode === "viewing" || (m.mode === "editing" ? canEdit : canSuggest),
  );
  return { payload, mode, setMode, available };
}

/** The ••• menu's Mode submenu. Nothing when there's no choice to make. */
export function EditModeMenuItems({ pageId, canEdit }: { pageId: string; canEdit: boolean }) {
  const { mode, setMode, available } = useModes(pageId, canEdit);
  if (available.length < 2) return null;
  const current = MODES.find((m) => m.mode === mode) ?? MODES[0]!;
  const Icon = current.icon;
  return (
    <MenuSub>
      <MenuSubTrigger icon={<Icon size={15} />}>
        <span className="flex w-full items-center">
          Mode
          <span className="ml-auto pl-3 text-[12px] text-[var(--text-tertiary)]">
            {current.label}
          </span>
        </span>
      </MenuSubTrigger>
      <MenuSubContent className="w-[232px]">
        <MenuRadioGroup value={mode} onValueChange={(v) => setMode(v as EditMode)}>
          {available.map((m) => {
            const ItemIcon = m.icon;
            return (
              <MenuRadioItem
                key={m.mode}
                value={m.mode}
                icon={<ItemIcon size={15} />}
                description={m.description}
              >
                {m.label}
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuSubContent>
    </MenuSub>
  );
}

/**
 * Says the page is in Suggesting mode, and takes you out of it. Also where the mode shortcuts
 * live, so they work wherever the topbar is.
 */
export function SuggestingBadge({
  pageId,
  canEdit,
  className,
}: {
  pageId: string;
  canEdit: boolean;
  className?: string;
}) {
  const { mode, setMode, available } = useModes(pageId, canEdit);

  useEffect(() => {
    if (available.length < 2) return;
    const onKey = (event: KeyboardEvent) => {
      // By physical key: ⌥⇧ turns `key` into symbols on a Mac.
      if (!(isMac ? event.metaKey : event.ctrlKey) || !event.altKey || !event.shiftKey) return;
      for (const m of available)
        if (event.code === `Key${EDIT_MODE_KEYS[m.mode].slice(-1)}`) {
          event.preventDefault();
          setMode(m.mode);
          return;
        }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [available, setMode]);

  if (mode !== "suggesting") return null;
  const leaveTo: EditMode = canEdit ? "editing" : "viewing";
  return (
    <span className={cn("easel-mode-switch easel-fade", className)} data-mode="suggesting">
      <PenLine size={14} />
      <span className="easel-mode-switch-label">Suggesting</span>
      {available.length > 1 ? (
        <Tooltip label={canEdit ? "Back to editing" : "Stop suggesting"}>
          <button
            type="button"
            className="easel-mode-switch-close"
            aria-label={canEdit ? "Back to editing" : "Stop suggesting"}
            onClick={() => setMode(leaveTo)}
          >
            <X size={12} />
          </button>
        </Tooltip>
      ) : null}
    </span>
  );
}
