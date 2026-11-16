"use client";

import {
  AUTOFILL_KIND_META,
  type AutofillConfig,
  type AutofillKind,
  TRANSLATE_LANGUAGES,
  autofillOf,
  kindsForType,
} from "@/ai/autofill";
import { ApiError, apiPatch, apiPost } from "@/lib/fetcher";
import { AiMark, AiThinking } from "@/ui/ai";
import { Select, Switch, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useId, useRef, useState } from "react";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO } from "../../types";

/**
 * The Autofill panel of a property's menu: turn it on, say what it should write, and fill rows.
 * Every change saves as it is made, like the rest of the property menu.
 */

const fieldSelectClass =
  "h-8 w-full justify-between overflow-hidden bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)]";

const PROMPT_PLACEHOLDER: Partial<Record<PropertyDTO["type"], string>> = {
  text: "For example: the customer’s main complaint, in one sentence",
  number: "For example: the total amount quoted, as a number",
  date: "For example: the deadline mentioned in the page",
  url: "For example: the link to the design file",
  checkbox: "For example: does the page mention a blocker?",
  select: "For example: which team should pick this up",
  multi_select: "For example: the products this feedback is about",
};

type FillResult = {
  filled: number;
  skipped: number;
  failed: number;
  queued: number;
  error?: string | null;
};

export function AutofillConfigEditor({
  property,
  store,
  autoFocus,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
  /** Opened for a property just made: put the caret in its instruction, if it needs one. */
  autoFocus?: boolean;
}) {
  const { refresh, database } = store;
  const { toast } = useToast();
  const saved = autofillOf(property);
  const kinds = kindsForType(property.type);
  const [prompt, setPrompt] = useState(saved?.prompt ?? "");
  const [filling, setFilling] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const promptId = useId();
  const lastSaved = useRef(saved?.prompt ?? "");
  const promptRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!autoFocus) return;
    // After the menu has put focus on itself.
    const id = requestAnimationFrame(() => promptRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    // Someone else changed the prompt (or it was just saved): follow it unless mid-edit.
    if ((saved?.prompt ?? "") !== lastSaved.current) {
      lastSaved.current = saved?.prompt ?? "";
      setPrompt(saved?.prompt ?? "");
    }
  }, [saved?.prompt]);

  const save = async (next: AutofillConfig | null) => {
    try {
      await apiPatch(`/api/properties/${property.id}`, { config: { ai: next } });
      refresh();
    } catch (e) {
      toast((e as Error).message || "Could not save autofill", { tone: "error" });
    }
  };

  // The menu can close without the instruction ever losing focus (Esc, a click outside), so
  // whatever was typed and not yet saved is saved as the panel goes.
  const unsaved = useRef<() => void>(() => {});
  unsaved.current = () => {
    const next = prompt.trim();
    if (!saved || next === (saved.prompt ?? "") || next === lastSaved.current) return;
    lastSaved.current = next;
    void save({ ...saved, prompt: next });
  };
  useEffect(() => () => unsaved.current(), []);

  const update = (patch: Partial<AutofillConfig>) => {
    if (saved) void save({ ...saved, ...patch });
  };

  const turnOn = () => {
    const kind = kinds[0] as AutofillKind;
    void save({ kind, auto: false });
  };

  const meta = saved ? AUTOFILL_KIND_META[saved.kind] : null;
  const needsPrompt = !!meta?.needsPrompt;
  const hasOptions = property.type === "select" || property.type === "multi_select";
  // A choice property with no options, and no permission to add any, has nothing to answer with.
  const noOptions =
    !!saved &&
    hasOptions &&
    saved.kind !== "sentiment" &&
    !saved.allowNewOptions &&
    !property.options?.length;
  const ready = !!saved && !noOptions && (!needsPrompt || !!saved.prompt?.trim());
  const loaded =
    store.rows.length + (store.groups ?? []).reduce((n, g) => n + (g.rows?.length ?? 0), 0);
  const total = Math.max(store.total, loaded);

  const fill = async () => {
    if (!database || filling) return;
    setFilling(true);
    setNote(null);
    try {
      const result = await apiPost<FillResult>("/api/ai/autofill", {
        databaseId: property.databaseId,
        all: true,
        propertyIds: [property.id],
      });
      if (result.queued) {
        setNote(
          `Filling ${result.queued.toLocaleString()} rows in the background. They update as they finish.`,
        );
      } else {
        // The fill itself has worked by now: a failed refresh must not read as a failed fill.
        await store.reloadRows().catch(() => {});
        const done = `Filled ${result.filled} ${result.filled === 1 ? "row" : "rows"}.`;
        const why = (result.error ?? "something went wrong").replace(/[.!?]*$/, ".");
        const problem = `${result.failed} could not be filled: ${why}`;
        setNote(
          result.failed
            ? result.filled
              ? `${done} ${problem}`
              : problem
            : result.filled
              ? done
              : "Nothing to fill: these rows have no content yet.",
        );
      }
    } catch (e) {
      setNote(
        e instanceof ApiError
          ? e.message
          : "Autofill could not run. Check your connection and try again.",
      );
    } finally {
      setFilling(false);
    }
  };

  return (
    <div className="flex w-[280px] max-w-[calc(100vw-24px)] flex-col gap-2.5 p-2.5">
      <div className="flex items-center gap-2">
        <AiMark size={16} />
        <span className="flex-1 text-[14px] font-medium text-[var(--text-primary)]">Autofill</span>
        <Switch
          aria-label="Autofill this property"
          checked={!!saved}
          onCheckedChange={(on) => (on ? turnOn() : void save(null))}
        />
      </div>

      {!saved ? (
        <p className="text-[12px] leading-[17px] text-[var(--text-secondary)] [text-wrap:pretty]">
          Fills this property in from the rest of the row: its title, its other properties and the
          page itself.
        </p>
      ) : (
        <>
          <label className="flex flex-col gap-1">
            <span className="px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
              What to write
            </span>
            <Select
              className={fieldSelectClass}
              value={saved.kind}
              onValueChange={(kind) => update({ kind: kind as AutofillKind })}
              options={kinds.map((kind) => ({
                value: kind,
                label: AUTOFILL_KIND_META[kind].label,
              }))}
            />
            <span className="px-0.5 text-[12px] leading-[16px] text-[var(--text-tertiary)]">
              {meta?.hint}
            </span>
          </label>

          {needsPrompt ? (
            <label className="flex flex-col gap-1" htmlFor={promptId}>
              <span className="px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
                Instruction
              </span>
              <Textarea
                ref={promptRef}
                id={promptId}
                rows={3}
                maxLength={1000}
                value={prompt}
                placeholder={PROMPT_PLACEHOLDER[property.type] ?? "What should go here?"}
                className="resize-none text-[13px] leading-[18px]"
                onChange={(e) => setPrompt(e.target.value)}
                onBlur={() => {
                  const next = prompt.trim();
                  if (next === (saved.prompt ?? "")) return;
                  lastSaved.current = next;
                  update({ prompt: next });
                }}
                onKeyDown={(e) => {
                  // Typing would otherwise run the menu's type-ahead and move focus away.
                  if (e.key.length === 1 || e.key === "Enter" || e.key === " ") e.stopPropagation();
                }}
              />
            </label>
          ) : null}

          {saved.kind === "translate" ? (
            <label className="flex flex-col gap-1">
              <span className="px-0.5 text-[12px] font-medium text-[var(--text-secondary)]">
                Language
              </span>
              <Select
                className={fieldSelectClass}
                value={saved.language ?? "English"}
                onValueChange={(language) => update({ language })}
                options={TRANSLATE_LANGUAGES.map((l) => ({ value: l, label: l }))}
              />
            </label>
          ) : null}

          {hasOptions && saved.kind !== "sentiment" ? (
            <div className="flex min-h-[30px] items-center justify-between gap-3 text-[14px]">
              <span className="flex flex-col">
                <span>Add new options</span>
                <span className="text-[12px] leading-[16px] text-[var(--text-tertiary)]">
                  When none of the existing ones fit
                </span>
              </span>
              <Switch
                aria-label="Let autofill add new options"
                checked={!!saved.allowNewOptions}
                onCheckedChange={(allowNewOptions) => update({ allowNewOptions })}
              />
            </div>
          ) : null}

          <div className="flex min-h-[30px] items-center justify-between gap-3 text-[14px]">
            <span className="flex flex-col">
              <span>Update automatically</span>
              <span className="text-[12px] leading-[16px] text-[var(--text-tertiary)]">
                A couple of minutes after a row changes
              </span>
            </span>
            <Switch
              aria-label="Update automatically"
              checked={!!saved.auto}
              onCheckedChange={(auto) => update({ auto })}
            />
          </div>

          <div className="border-t border-[var(--border)] pt-2.5">
            <button
              type="button"
              onClick={fill}
              disabled={!ready || !total}
              aria-busy={filling || undefined}
              className="easel-hover easel-press flex h-8 w-full items-center justify-center gap-1.5 rounded-[8px] bg-[var(--ai-bg)] px-2 text-[14px] font-medium text-[var(--ai-text)] outline-none hover:bg-[var(--ai-bg-strong)] focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none disabled:opacity-50"
            >
              {filling ? (
                <AiThinking label="Filling" mark={false} className="text-[14px]" />
              ) : (
                <>
                  <AiMark size={14} tone="current" />
                  {total > 1 ? `Fill all ${total.toLocaleString()} rows` : "Fill this row"}
                </>
              )}
            </button>
            <p
              className="mt-1.5 min-h-[16px] px-0.5 text-[12px] leading-[16px] text-[var(--text-tertiary)] [text-wrap:pretty]"
              aria-live="polite"
            >
              {note ??
                (noOptions
                  ? "Add an option, or turn on “Add new options”, first."
                  : !ready
                    ? "Add an instruction first."
                    : "Rows that have not changed since they were last filled are skipped.")}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
