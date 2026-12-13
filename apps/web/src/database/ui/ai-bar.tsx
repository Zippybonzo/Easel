"use client";

import { useAi } from "@/ai/context";
import { openAgent } from "@/ai/open";
import { DockFrame, useDockPlace } from "@/editor/ai/dock-frame";
import { AiMark, AiPromptBox, type AiPromptBoxHandle } from "@/ui/ai";
import { Filter, ListChecks, Pencil, Plus, Wand2 } from "@/ui/icons";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

/**
 * The AI bar for a database page: the same bar as at the foot of a page, but what is typed here
 * describes a change to the database (rows to add or edit, properties to add, a clean-up) and
 * Easel Agent makes it, with the database as the page it is working on. The agent already has the
 * tools for rows, properties and views; this is a place to ask without leaving the table.
 */

type Starter = { key: string; label: string; icon: ReactNode; lead: string };

const STARTERS: Starter[] = [
  { key: "rows", label: "Add rows", icon: <Plus size={14} />, lead: "Add rows: " },
  { key: "edit", label: "Update rows", icon: <Pencil size={14} />, lead: "Update the rows where " },
  {
    key: "property",
    label: "Add a property",
    icon: <ListChecks size={14} />,
    lead: "Add a property called ",
  },
  { key: "view", label: "Filter", icon: <Filter size={14} />, lead: "Show only rows where " },
  { key: "tidy", label: "Tidy up", icon: <Wand2 size={14} />, lead: "Tidy up this database: " },
];

export function DatabaseAiBar({ databaseId }: { databaseId: string }) {
  const ai = useAi();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const prompt = useRef<AiPromptBoxHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const place = useDockPlace(
    useCallback(
      () =>
        document.querySelector<HTMLElement>(`[data-database-page="${CSS.escape(databaseId)}"]`),
      [databaseId],
    ),
  );

  const collapse = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  // A press elsewhere with nothing typed closes it.
  useEffect(() => {
    if (!open || query.trim()) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target)) return;
      collapse();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, query, collapse]);

  if (!place || !ai.can("agent")) return null;

  const submit = (value: string) => {
    const instruction = value.trim();
    if (!instruction) return;
    collapse();
    openAgent({ prompt: instruction, send: true, pageId: databaseId, fresh: true });
  };

  const placeholder = "Describe a change to this database…";
  return (
    <DockFrame
      place={place}
      open={open}
      hidden={false}
      rootRef={root}
      idle="Ask AI…"
      onExpand={() => setOpen(true)}
    >
      <div className="ai-dock-chips">
        {STARTERS.map((starter) => (
          <button
            key={starter.key}
            type="button"
            className="ai-dock-chip"
            onClick={() => {
              setQuery(starter.lead);
              requestAnimationFrame(() => prompt.current?.focusEnd());
            }}
          >
            {starter.icon}
            {starter.label}
          </button>
        ))}
      </div>
      <AiPromptBox
        ref={prompt}
        className="ai-dock-prompt"
        value={query}
        onChange={setQuery}
        onSubmit={submit}
        onEscape={collapse}
        autoFocus
        maxRows={6}
        placeholder={placeholder}
        aria-label={placeholder}
        leading={<AiMark size={16} />}
      />
    </DockFrame>
  );
}
