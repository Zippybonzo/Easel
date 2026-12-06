"use client";

import { useAi } from "@/ai/context";
import { ApiError, api, apiPatch } from "@/lib/fetcher";
import {
  FUNCTIONS,
  compileFormula,
  functionNames,
  resultTypeName,
  runFormula,
} from "@/server/formulas";
import { propTypeMap, toFormulaValue } from "@/server/formulas/bridge";
import { AiMark } from "@/ui/ai/mark";
import { AiPromptBox } from "@/ui/ai/prompt-box";
import { Button } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { AlertCircle, Search } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { type CompletionContext, autocompletion, closeBrackets } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, placeholder as cmPlaceholder, keymap } from "@codemirror/view";
import { useEffect, useMemo, useRef, useState } from "react";
import { formulaProperty } from "../properties/formula";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";
import { NumberMeter } from "./cells";
import { propertyIconOf } from "./layout-meta";
import { NumberDisplayFields } from "./number-display";

export function FormulaEditor({
  property,
  store,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
}) {
  const { database, rows, refresh } = store;
  const host = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [expression, setExpression] = useState(property.config?.expression ?? "");
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const ai = useAi();
  const [ask, setAsk] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; error?: boolean } | null>(null);
  const askAbort = useRef<AbortController | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<string | null>(null);

  /** Describe it, get a formula that is known to compile, written into the editor. */
  const describe = async (request: string) => {
    if (!database || asking) return;
    const controller = new AbortController();
    askAbort.current = controller;
    setAsking(true);
    setAnswer(null);
    try {
      // Stop cancels the request itself, not only the wait for it.
      const result = await api<{ formula: string; explanation: string }>("/api/ai/formula", {
        method: "POST",
        signal: controller.signal,
        json: {
          databaseId: property.databaseId,
          propertyId: property.id,
          request,
          current: viewRef.current?.state.doc.toString() || null,
        },
      });
      if (controller.signal.aborted) return;
      const view = viewRef.current;
      if (view)
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: result.formula },
          selection: { anchor: result.formula.length },
        });
      setAnswer({ text: result.explanation || "Written. Check the result below, then save." });
      setAsk("");
    } catch (e) {
      if (controller.signal.aborted) return;
      setAnswer({
        text:
          e instanceof ApiError
            ? e.message
            : "Couldn’t reach the server. Check your connection and try again.",
        error: true,
      });
    } finally {
      if (askAbort.current === controller) {
        askAbort.current = null;
        setAsking(false);
      }
    }
  };

  useEffect(() => () => askAbort.current?.abort(), []);

  const propTypes = useMemo(
    () => propTypeMap((database?.properties ?? []).filter((p) => p.id !== property.id)),
    [database, property.id],
  );

  const compiled = useMemo(() => compileFormula(expression, propTypes), [expression, propTypes]);

  const previewRow = rows.find((r) => r.id === previewId) ?? rows[0] ?? null;
  const preview = useMemo(() => {
    if (!compiled.ok || !previewRow || !database) return null;
    const props = new Map<string, any>();
    for (const p of database.properties)
      props.set(p.name, toFormulaValue(p, previewRow.values[p.id], {}));
    const result = runFormula(compiled.compiled, { props, pageId: previewRow.id });
    if (!result.ok) return { error: result.error.message };
    const value = result.value instanceof Date ? result.value.toISOString() : result.value;
    return { value };
  }, [compiled, previewRow, database]);

  const previewText = (() => {
    if (!preview || "error" in preview) return "";
    return formulaProperty.toText(preview.value, {
      ...(property.config as any),
      resultType: compiled.ok ? resultTypeName(compiled.compiled.resultType) : "null",
    });
  })();

  const resultType = compiled.ok ? resultTypeName(compiled.compiled.resultType) : null;
  const display = property.config ?? {};
  const patchDisplay = async (next: Record<string, unknown>) => {
    try {
      await apiPatch(`/api/properties/${property.id}`, { config: next });
      refresh();
    } catch (e) {
      toast((e as Error).message || "Could not save the display", { tone: "error" });
    }
  };

  const insert = (text: string) => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
    });
    view.focus();
  };

  const needle = filter.trim().toLowerCase();
  const propertyItems = (database?.properties ?? [])
    .filter((p) => p.id !== property.id && (!needle || p.name.toLowerCase().includes(needle)))
    .slice(0, 60);
  const functionItems = functionNames
    .filter((name) => !needle || name.toLowerCase().includes(needle))
    .slice(0, 80);
  const pickedFn = picked ? FUNCTIONS[picked] : null;
  const typeLabel = (t: { k: string; of?: any }): string =>
    t.k === "list" ? `list<${typeLabel(t.of)}>` : t.k === "string" ? "text" : t.k;
  const signature = (name: string) => {
    const fn = FUNCTIONS[name]!;
    const parts = fn.params.map(
      (p, i) => `${typeLabel(p)}${i >= fn.params.length - (fn.optional ?? 0) ? "?" : ""}`,
    );
    if (fn.variadic) parts.push(`...${typeLabel(fn.variadic)}`);
    return `${name}(${parts.join(", ")})`;
  };

  useEffect(() => {
    if (!host.current || viewRef.current) return;
    const completions = (context: CompletionContext) => {
      const word = context.matchBefore(/[\w"().]*/);
      if (!word || (word.from === word.to && !context.explicit)) return null;
      const propOptions = (database?.properties ?? [])
        .filter((p) => p.id !== property.id)
        .map((p) => ({
          label: `prop("${p.name}")`,
          type: "variable",
          detail: p.type,
        }));
      const fnOptions = functionNames.map((name) => ({
        label: name,
        type: "function",
        detail: FUNCTIONS[name]!.description,
        apply: `${name}(`,
      }));
      return { from: word.from, options: [...propOptions, ...fnOptions] };
    };

    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: expression,
        extensions: [
          history(),
          closeBrackets(),
          autocompletion({ override: [completions] }),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          cmPlaceholder('prop("Price") * prop("Quantity")'),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "Formula" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) setExpression(update.state.doc.toString());
          }),
          EditorView.theme({
            "&": { fontSize: "13px", fontFamily: "var(--font-mono)" },
            ".cm-content": { padding: "10px", minHeight: "84px" },
            "&.cm-focused": { outline: "none" },
            ".cm-line": { padding: "0" },
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [database, property.id]);

  return (
    <div className="w-[560px] max-w-[calc(100vw-24px)]">
      <div className="px-3 pb-1 pt-2.5 text-[14px] font-semibold">Edit formula</div>
      <div className="flex flex-col gap-2 px-2 pb-2">
        {ai.can("autofill") ? (
          <div>
            <AiPromptBox
              flat
              value={ask}
              onChange={setAsk}
              onSubmit={describe}
              onStop={() => {
                askAbort.current?.abort();
                askAbort.current = null;
                setAsking(false);
              }}
              working={asking}
              maxRows={4}
              leading={<AiMark size={15} working={asking} />}
              placeholder={
                expression.trim()
                  ? "Describe a change, or ask what is wrong…"
                  : "Write, fix, or explain a formula…"
              }
              aria-label="Describe the formula"
              submitLabel="Write formula"
              onKeyDown={(e) => {
                // Typing would otherwise run the menu's type-ahead and move focus away.
                if (e.key.length === 1 || e.key === " ") e.stopPropagation();
              }}
            />
            {answer ? (
              <p
                className={
                  answer.error
                    ? "ai-rise mt-1.5 px-0.5 text-[12px] leading-[16px] text-[var(--danger-text)] [text-wrap:pretty]"
                    : "ai-rise mt-1.5 px-0.5 text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]"
                }
                aria-live="polite"
              >
                {answer.text}
              </p>
            ) : null}
          </div>
        ) : null}
        <div
          ref={host}
          className="overflow-hidden rounded-[8px] bg-[var(--bg-input)] shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]"
          style={!compiled.ok ? { boxShadow: "inset 0 0 0 1px var(--danger)" } : undefined}
        />
        {!compiled.ok ? (
          <p
            className="flex items-start gap-1.5 text-[12px] leading-[16px] text-[var(--danger-text)] [text-wrap:pretty]"
            aria-live="polite"
          >
            <AlertCircle size={14} className="mt-px shrink-0" />
            <span>
              {compiled.error.message}
              {compiled.error.position ? ` (at character ${compiled.error.position + 1})` : ""}
            </span>
          </p>
        ) : null}
      </div>

      <div className="flex items-center gap-3 border-t border-[var(--border)] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <span className="shrink-0">Preview with</span>
          {rows.length ? (
            <Select
              className="h-7 max-w-[220px] bg-transparent text-[12px]"
              aria-label="Row to preview with"
              value={previewRow?.id ?? ""}
              onValueChange={setPreviewId}
              options={rows
                .slice(0, 50)
                .map((r) => ({ value: r.id, label: r.title || "Untitled" }))}
            />
          ) : (
            <span>no rows yet</span>
          )}
        </div>
        {resultType ? (
          <span className="shrink-0 rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)]">
            Type: {resultType === "string" ? "text" : resultType}
          </span>
        ) : null}
      </div>
      <div className="flex min-h-[40px] items-center gap-3 px-3 pb-2.5 text-[14px]">
        {preview && "error" in preview ? (
          <span className="text-[var(--danger-text)]">Error: {preview.error}</span>
        ) : preview ? (
          <>
            <span className="tabular-nums">{previewText || "Empty"}</span>
            {typeof preview.value === "number" && (display.showAs ?? "number") !== "number" ? (
              <span className="flex w-[120px] items-center">
                <NumberMeter
                  value={preview.value}
                  config={{
                    ...display,
                    divideBy: display.divideBy ?? (display.numberFormat === "percent" ? 1 : 100),
                  }}
                />
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-[var(--text-tertiary)]">
            {compiled.ok && compiled.compiled.dependencies.length
              ? `Uses ${compiled.compiled.dependencies.join(", ")}`
              : "Write a formula to see a result"}
          </span>
        )}
      </div>

      {resultType === "number" ? (
        <div className="border-t border-[var(--border)] px-3 py-2.5">
          <div className="mb-1.5 text-[12px] font-medium text-[var(--text-secondary)]">Display</div>
          <div className="grid grid-cols-2 gap-2">
            <NumberDisplayFields config={display} formatKey="numberFormat" onPatch={patchDisplay} />
          </div>
        </div>
      ) : null}

      <div className="border-t border-[var(--border)]">
        <div className="flex items-center gap-2 px-3 pt-2">
          <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
          <Input
            aria-label="Search properties and functions"
            placeholder="Search properties and built-ins"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key.length === 1 || e.key === " ") e.stopPropagation();
            }}
          />
        </div>
        <div className="flex h-[184px] min-h-0 gap-0 px-1 pb-1 pt-1">
          <div className="easel-scroll w-[230px] shrink-0 overflow-y-auto px-1">
            {propertyItems.length ? (
              <div className="px-1.5 pb-1 pt-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                Properties
              </div>
            ) : null}
            {propertyItems.map((p) => (
              <button
                key={p.id}
                type="button"
                className="easel-hover flex h-7 w-full items-center gap-2 rounded-[6px] px-1.5 text-left text-[13px] hover:bg-[var(--bg-hover)]"
                onClick={() => insert(`prop("${p.name}")`)}
              >
                <Icon
                  name={propertyIconOf(p)}
                  size={14}
                  className="shrink-0 text-[var(--text-secondary)]"
                />
                <span className="truncate">{p.name}</span>
              </button>
            ))}
            <div className="px-1.5 pb-1 pt-2 text-[12px] font-medium text-[var(--text-secondary)]">
              Built-ins
            </div>
            {functionItems.map((name) => (
              <button
                key={name}
                type="button"
                className={`easel-hover flex h-7 w-full items-center gap-2 rounded-[6px] px-1.5 text-left font-[family-name:var(--font-mono)] text-[12px] hover:bg-[var(--bg-hover)] ${picked === name ? "bg-[var(--bg-hover)]" : ""}`}
                onMouseEnter={() => setPicked(name)}
                onFocus={() => setPicked(name)}
                onClick={() => insert(`${name}(`)}
              >
                <span className="truncate">{name}</span>
              </button>
            ))}
            {!propertyItems.length && !functionItems.length ? (
              <p className="px-1.5 py-3 text-[13px] text-[var(--text-secondary)]">
                Nothing matches.
              </p>
            ) : null}
          </div>
          <div className="min-w-0 flex-1 border-l border-[var(--border)] px-3 py-2">
            {pickedFn && picked ? (
              <>
                <div className="font-[family-name:var(--font-mono)] text-[12px] leading-[18px] [overflow-wrap:anywhere]">
                  {signature(picked)}
                </div>
                <p className="mt-1.5 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
                  {pickedFn.description}
                </p>
                <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
                  Returns{" "}
                  {typeof pickedFn.returns === "function"
                    ? "a value that depends on its arguments"
                    : typeLabel(pickedFn.returns)}
                </p>
              </>
            ) : (
              <p className="text-[13px] leading-[18px] text-[var(--text-tertiary)] [text-wrap:pretty]">
                Point at a built-in to see what it does. Click a property or built-in to put it in
                the formula.
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex justify-end border-t border-[var(--border)] px-3 py-2">
        <Button
          size="sm"
          variant="primary"
          disabled={!compiled.ok}
          loading={saving}
          onClick={async () => {
            if (!compiled.ok) return;
            setSaving(true);
            try {
              await apiPatch(`/api/properties/${property.id}`, {
                config: {
                  expression,
                  resultType: resultTypeName(compiled.compiled.resultType),
                },
              });
              refresh();
              toast("Formula saved");
            } catch (e) {
              toast((e as Error).message || "Could not save the formula", { tone: "error" });
            } finally {
              setSaving(false);
            }
          }}
        >
          Save formula
        </Button>
      </div>
    </div>
  );
}
