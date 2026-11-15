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
import { AlertCircle } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { type CompletionContext, autocompletion, closeBrackets } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, placeholder as cmPlaceholder, keymap } from "@codemirror/view";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";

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

  const preview = useMemo(() => {
    if (!compiled.ok || !rows.length || !database) return null;
    const row = rows[0]!;
    const props = new Map<string, any>();
    for (const p of database.properties) props.set(p.name, toFormulaValue(p, row.values[p.id], {}));
    const result = runFormula(compiled.compiled, { props, pageId: row.id });
    return result.ok
      ? String(
          result.value instanceof Date
            ? result.value.toISOString().slice(0, 10)
            : Array.isArray(result.value)
              ? result.value.join(", ")
              : (result.value ?? ""),
        )
      : `Error: ${result.error.message}`;
  }, [compiled, rows, database]);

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
            ".cm-content": { padding: "8px", minHeight: "64px" },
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
    <div className="w-[420px] max-w-[calc(100vw-24px)] p-2">
      {ai.can("autofill") ? (
        <div className="mb-2">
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
                : "Describe what to calculate…"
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
          className="mt-1.5 flex items-start gap-1.5 text-[12px] leading-[16px] text-[var(--danger-text)] [text-wrap:pretty]"
          aria-live="polite"
        >
          <AlertCircle size={14} className="mt-px shrink-0" />
          <span>
            {compiled.error.message}
            {compiled.error.position ? ` (at character ${compiled.error.position + 1})` : ""}
          </span>
        </p>
      ) : (
        <>
          <p className="mt-1.5 text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]">
            Returns {resultTypeName(compiled.compiled.resultType)}
            {compiled.compiled.dependencies.length
              ? ` · uses ${compiled.compiled.dependencies.join(", ")}`
              : ""}
          </p>
          {preview !== null ? (
            <p className="mt-1.5 truncate rounded-[8px] bg-[var(--bg-hover)] px-2 py-1 text-[12px] leading-[16px] text-[var(--text-secondary)]">
              First row: <span className="text-[var(--text-primary)]">{preview}</span>
            </p>
          ) : null}
        </>
      )}
      <Button
        size="sm"
        variant="primary"
        className="mt-2"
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
  );
}
