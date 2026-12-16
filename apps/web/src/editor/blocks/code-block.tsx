"use client";

import { cn } from "@/lib/cn";
import { Check, ChevronDown, Copy, MessageSquareText, MoreHorizontal, WrapText } from "@/ui/icons";
import { Menu, MenuCheckboxItem, MenuContent, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { createCodeBlockSpec } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { SUPPORTED_LANGUAGES } from "../code-languages";
import { BarButton, BlockBar, CaptionField } from "./block-chrome";
import { withInputRules } from "./check-list";

// Highlighting is Easel's own plugin (editor/code-highlight.ts); the spec only needs the list.
const options = { supportedLanguages: SUPPORTED_LANGUAGES, defaultLanguage: "text" };
const base = createCodeBlockSpec(options as any);

export const CODE_LANGUAGES = Object.entries(options.supportedLanguages)
  .map(([id, meta]) => ({ id, name: meta.name, aliases: meta.aliases ?? [] }))
  .sort((a, b) => (a.id === "text" ? -1 : b.id === "text" ? 1 : a.name.localeCompare(b.name)));

export const MERMAID_VIEWS = ["code", "preview", "split"] as const;
export type MermaidView = (typeof MERMAID_VIEWS)[number];

export function languageName(id: string): string {
  const value = (id || "text").toLowerCase();
  const hit = CODE_LANGUAGES.find((l) => l.id === value || l.aliases.includes(value));
  return hit?.name ?? id;
}

export const isMermaid = (language: string) => /^(mermaid|mmd)$/i.test(language ?? "");

export function filterLanguages(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return CODE_LANGUAGES;
  return CODE_LANGUAGES.filter(
    (l) =>
      l.name.toLowerCase().includes(q) || l.id.includes(q) || l.aliases.some((a) => a.includes(q)),
  );
}

const MermaidPreview = dynamic(() => import("./mermaid-preview").then((m) => m.MermaidPreview), {
  ssr: false,
  loading: () => (
    <div contentEditable={false} className="easel-mermaid">
      <div className="easel-mermaid-empty">Rendering diagram…</div>
    </div>
  ),
});

function LanguagePicker({
  value,
  editable,
  onChange,
}: {
  value: string;
  editable: boolean;
  onChange: (language: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useMemo(() => filterLanguages(query), [query]);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const label = languageName(value);
  if (!editable) return <span className="easel-code-lang">{label}</span>;

  const choose = (id: string) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="easel-code-lang"
          data-open={open || undefined}
          aria-label={`Language: ${label}`}
          title="Change language"
          onMouseDown={(e) => e.preventDefault()}
        >
          {label}
          <ChevronDown size={14} aria-hidden className="text-[var(--text-tertiary)]" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[220px] p-1" onCloseAutoFocus={(e) => e.preventDefault()}>
        <input
          autoFocus
          value={query}
          placeholder="Search languages…"
          aria-label="Search languages"
          className="easel-popover-search"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(list.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const hit = list[active];
              if (hit) choose(hit.id);
            }
          }}
        />
        <div ref={listRef} className="easel-scroll max-h-[260px] overflow-y-auto pt-1">
          {list.length ? (
            list.map((lang, index) => (
              <button
                key={lang.id}
                type="button"
                data-index={index}
                className={cn(
                  "flex min-h-[28px] w-full scroll-my-1 items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-primary)]",
                  // The highlight lands at once and eases off the row it leaves.
                  index === active ? "bg-[var(--bg-hover)]" : "transition-colors",
                )}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(lang.id)}
              >
                <span className="min-w-0 flex-1 truncate">{lang.name}</span>
                {lang.id === (value || "text") ? (
                  <Check size={14} aria-hidden className="shrink-0 text-[var(--text-secondary)]" />
                ) : null}
              </button>
            ))
          ) : (
            <div className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">
              No matching languages
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function plainCode(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content.map((node: any) => (typeof node?.text === "string" ? node.text : "")).join("");
}

function CodeBlockView({
  block,
  editor,
  contentRef,
}: {
  block: any;
  editor: any;
  contentRef: (node: HTMLElement | null) => void;
}) {
  const { language, caption, wrap, view } = block.props as {
    language: string;
    caption: string;
    wrap: boolean;
    view: MermaidView;
  };
  const editable = editor.isEditable;
  const code = plainCode(block.content);
  const mermaid = isMermaid(language);
  const [copied, setCopied] = useState(false);
  const [captioning, setCaptioning] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { toast } = useToast();
  const update = (props: Record<string, unknown>) => editor.updateBlock(block, { props } as any);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const copy = () => {
    void navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopied(true);
        clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => toast("Couldn’t copy the code to the clipboard", { tone: "error" }));
  };

  const shownView: MermaidView = mermaid ? view : "code";

  return (
    <figure className="easel-code-figure">
      <div
        className="easel-code"
        data-wrap={wrap || undefined}
        data-mermaid={mermaid || undefined}
        data-view={shownView}
      >
        <BlockBar className="easel-code-bar">
          <LanguagePicker
            value={language}
            editable={editable}
            onChange={(next) => update({ language: next })}
          />
          <span className="flex-1" />
          {mermaid ? (
            <div className="easel-segmented" role="radiogroup" aria-label="Diagram view">
              {MERMAID_VIEWS.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={shownView === option}
                  data-active={shownView === option || undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => (editable ? update({ view: option }) : undefined)}
                  disabled={!editable && shownView !== option}
                >
                  {option === "code" ? "Code" : option === "preview" ? "Preview" : "Split"}
                </button>
              ))}
            </div>
          ) : null}
          <BarButton label={copied ? "Copied" : "Copy code"} onClick={copy}>
            {copied ? (
              <Check size={14} className="easel-conjure" aria-hidden />
            ) : (
              <Copy size={14} aria-hidden />
            )}
            <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
          </BarButton>
          {editable ? (
            <>
              <BarButton
                label={caption ? "Edit caption" : "Add caption"}
                onClick={() => setCaptioning(true)}
                active={!!caption || captioning}
              >
                <MessageSquareText size={14} aria-hidden />
              </BarButton>
              <Menu modal={false}>
                <MenuTrigger asChild>
                  <BarButton label="More options">
                    <MoreHorizontal size={14} aria-hidden />
                  </BarButton>
                </MenuTrigger>
                <MenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
                  <MenuCheckboxItem
                    checked={!!wrap}
                    icon={<WrapText size={15} />}
                    onCheckedChange={(next) => update({ wrap: next })}
                  >
                    Wrap code
                  </MenuCheckboxItem>
                </MenuContent>
              </Menu>
            </>
          ) : null}
        </BlockBar>
        <div className="easel-code-panes">
          <pre className="easel-code-pre" spellCheck={false}>
            <code ref={contentRef} />
          </pre>
          {mermaid && shownView !== "code" ? <MermaidPreview code={code} /> : null}
        </div>
      </div>
      {caption || captioning ? (
        <CaptionField
          value={caption}
          editable={editable}
          autoFocus={captioning}
          onCommit={(next) => update({ caption: next })}
          onDone={() => setCaptioning(false)}
        />
      ) : null}
    </figure>
  );
}

export const CodeBlock = createReactBlockSpec(
  {
    type: "codeBlock",
    propSchema: {
      language: { default: "text" },
      caption: { default: "" },
      wrap: { default: false },
      view: { default: "split", values: MERMAID_VIEWS as unknown as string[] },
    },
    content: "inline",
  },
  {
    meta: base.implementation.meta,
    parse: base.implementation.parse as any,
    parseContent: base.implementation.parseContent,
    render: (props) => <CodeBlockView {...(props as any)} />,
    toExternalHTML: ({ block, contentRef }) => (
      <pre>
        <code
          ref={contentRef}
          className={`language-${block.props.language}`}
          data-language={block.props.language}
        />
      </pre>
    ),
  },
  // The "```" rule swaps the paragraph for this React node view, which mounts its content
  // element a tick later, so the caret lands after the block. Put it back inside.
  withInputRules(base.extensions, (rule) => ({
    ...rule,
    replace: (context) => {
      const result = rule.replace(context);
      if (result) {
        const editor = context.editor as any;
        const id = editor.getTextCursorPosition().block.id;
        setTimeout(() => {
          try {
            editor.setTextCursorPosition(id, "start");
            editor.focus();
          } catch {}
        });
      }
      return result;
    },
  })),
);
