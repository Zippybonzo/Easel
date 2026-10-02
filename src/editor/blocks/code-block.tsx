"use client";

import { cn } from "@/lib/cn";
import { Check, ChevronDown, Copy, MessageSquareText, MoreHorizontal, WrapText } from "@/ui/icons";
import { Menu, MenuCheckboxItem, MenuContent, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { codeBlockOptions } from "@blocknote/code-block";
import { createCodeBlockSpec } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BarButton, BlockBar, CaptionField, useIsDark } from "./block-chrome";

const options = {
  ...(codeBlockOptions as unknown as {
    supportedLanguages: Record<string, { name: string; aliases?: string[] }>;
  }),
  defaultLanguage: "text",
};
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

let mermaidModule: Promise<any> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let renders = 0;

function renderMermaid(code: string, dark: boolean): Promise<string> {
  const job = queue.then(async () => {
    mermaidModule ??= import("mermaid").then((m) => m.default);
    const mermaid = await mermaidModule;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark ? "dark" : "neutral",
      fontFamily: "inherit",
    });
    await mermaid.parse(code);
    const { svg } = await mermaid.render(`easel-mermaid-${++renders}`, code);
    return svg as string;
  });
  queue = job.catch(() => {});
  return job;
}

function MermaidPreview({ code }: { code: string }) {
  const dark = useIsDark();
  const [state, setState] = useState<{ svg: string; error: string; loading: boolean }>({
    svg: "",
    error: "",
    loading: true,
  });

  useEffect(() => {
    if (!code.trim()) {
      setState({ svg: "", error: "", loading: false });
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      renderMermaid(code, dark)
        .then((svg) => {
          if (!cancelled) setState({ svg, error: "", loading: false });
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          const message = e instanceof Error ? e.message : String(e);
          setState((prev) => ({
            ...prev,
            error: message.split("\n").slice(0, 4).join("\n"),
            loading: false,
          }));
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, dark]);

  return (
    <div contentEditable={false} className="easel-mermaid" data-error={!!state.error || undefined}>
      {!code.trim() ? (
        <div className="easel-mermaid-empty">Write Mermaid syntax to draw a diagram</div>
      ) : state.error && !state.svg ? (
        <pre className="easel-mermaid-error">{state.error}</pre>
      ) : state.svg ? (
        <div
          className="easel-mermaid-svg"
          // Mermaid runs with securityLevel "strict", which sanitises its own output.
          dangerouslySetInnerHTML={{ __html: state.svg }}
        />
      ) : (
        <div className="easel-mermaid-empty">Rendering diagram…</div>
      )}
      {state.error && state.svg ? <pre className="easel-mermaid-error">{state.error}</pre> : null}
    </div>
  );
}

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
          onMouseDown={(e) => e.preventDefault()}
        >
          {label}
          <ChevronDown size={12} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[220px] p-1" onCloseAutoFocus={(e) => e.preventDefault()}>
        <input
          autoFocus
          value={query}
          placeholder="Search for a language…"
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
                  "flex h-[28px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px]",
                  index === active && "bg-[var(--bg-hover)]",
                )}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(lang.id)}
              >
                <span className="min-w-0 flex-1 truncate">{lang.name}</span>
                {lang.id === (value || "text") ? (
                  <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
                ) : null}
              </button>
            ))
          ) : (
            <div className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">No languages</div>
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
  const update = (props: Record<string, unknown>) => editor.updateBlock(block, { props } as any);

  const copy = () => {
    void navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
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
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </BarButton>
          {editable ? (
            <>
              <BarButton
                label="Caption"
                onClick={() => setCaptioning(true)}
                active={!!caption || captioning}
              >
                <MessageSquareText size={14} />
              </BarButton>
              <Menu modal={false}>
                <MenuTrigger asChild>
                  <BarButton label="More options">
                    <MoreHorizontal size={14} />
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
  base.extensions,
);
