"use client";

import { autocompletion, closeBrackets, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { HighlightStyle, bracketMatching, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, placeholder as cmPlaceholder, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { PromQLExtension } from "@prometheus-io/codemirror-promql";
import { useEffect, useRef } from "react";
import { promBase, workspaceFetch } from "./use-grafana";

const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--color-text-purple)" },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.name)],
    color: "var(--color-text-blue)",
  },
  { tag: tags.labelName, color: "var(--color-text-orange)" },
  { tag: tags.string, color: "var(--color-text-green)" },
  { tag: tags.number, color: "var(--color-text-pink)" },
  {
    tag: [tags.operator, tags.compareOperator, tags.arithmeticOperator],
    color: "var(--color-text-brown)",
  },
  { tag: tags.comment, color: "var(--text-tertiary)", fontStyle: "italic" },
  { tag: tags.invalid, color: "var(--danger)" },
]);

const theme = EditorView.theme({
  "&": {
    fontSize: "13px",
    backgroundColor: "var(--bg-input)",
    borderRadius: "8px",
    boxShadow: "inset 0 0 0 1px var(--border)",
  },
  "&.cm-focused": { outline: "none", boxShadow: "var(--shadow-focus)" },
  ".cm-content": {
    fontFamily: "var(--font-mono)",
    padding: "7px 8px",
    minHeight: "34px",
    caretColor: "var(--text-primary)",
  },
  ".cm-line": { padding: "0" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "20px" },
  ".cm-placeholder": { color: "var(--text-tertiary)" },
  ".cm-tooltip": {
    border: "none",
    borderRadius: "10px",
    backgroundColor: "var(--bg-primary)",
    boxShadow: "var(--shadow-popover)",
    overflow: "hidden",
  },
  ".cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-mono)",
    fontSize: "12px",
    maxHeight: "260px",
  },
  ".cm-tooltip-autocomplete > ul > li": { padding: "3px 8px !important" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--bg-hover)",
    color: "var(--text-primary)",
  },
  ".cm-completionDetail": { color: "var(--text-tertiary)", fontStyle: "normal", marginLeft: "8px" },
  ".cm-completionInfo": { fontSize: "12px", padding: "6px 8px", maxWidth: "320px" },
  ".cm-diagnostic": { fontSize: "12px" },
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy var(--danger)",
  },
});

/**
 * A PromQL editor with Prometheus's own grammar: highlighting, linting, and autocomplete of
 * functions, metric names, labels and values read live through the workspace's Grafana.
 * Ctrl/⌘ + Enter runs the query.
 */
export function PromQLEditor({
  value,
  datasourceUid,
  onChange,
  onRun,
  readOnly,
  autoFocus,
}: {
  value: string;
  datasourceUid: string;
  onChange: (next: string) => void;
  onRun?: () => void;
  readOnly?: boolean;
  autoFocus?: boolean;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const language = useRef(new Compartment());
  const handlers = useRef({ onChange, onRun });
  handlers.current = { onChange, onRun };

  useEffect(() => {
    if (!host.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        closeBrackets(),
        bracketMatching(),
        autocompletion({ icons: false, activateOnTyping: true }),
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              handlers.current.onRun?.();
              return true;
            },
          },
          ...completionKeymap,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        language.current.of([]),
        syntaxHighlighting(highlight),
        cmPlaceholder("Write a PromQL query, such as rate(http_requests_total[5m])"),
        EditorView.lineWrapping,
        EditorState.readOnly.of(!!readOnly),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) handlers.current.onChange(update.state.doc.toString());
        }),
        // Keep the editor's keys away from the page editor around the dialog.
        EditorView.domEventHandlers({ keydown: (e) => e.stopPropagation() }),
        theme,
      ],
    });
    view.current = new EditorView({ state, parent: host.current });
    if (autoFocus) view.current.focus();
    return () => {
      view.current?.destroy();
      view.current = null;
    };
  }, []);

  // The completion source follows the chosen data source.
  useEffect(() => {
    const promql = new PromQLExtension().setComplete({
      remote: {
        url: promBase(datasourceUid),
        httpMethod: "GET",
        fetchFn: workspaceFetch,
        lookbackInterval: 12 * 60 * 60 * 1000,
        cache: { maxAge: 5 * 60 * 1000 },
      },
    });
    view.current?.dispatch({ effects: language.current.reconfigure(promql.asExtension()) });
  }, [datasourceUid]);

  // Outside changes (switching from the builder) replace the text.
  useEffect(() => {
    const current = view.current;
    if (!current || current.state.doc.toString() === value) return;
    current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: value } });
  }, [value]);

  return <div ref={host} className="min-w-0 flex-1" />;
}
