"use client";

import { apiGet, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Textarea } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec, createReactInlineContentSpec } from "@blocknote/react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Loader2, RefreshCw, Sigma } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { usePageRef } from "./page-blocks";

function renderKatex(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, { displayMode, throwOnError: false, output: "html" });
  } catch (e) {
    return `<span style="color:var(--danger)">${String((e as Error).message)}</span>`;
  }
}

export const Equation = createReactBlockSpec(
  {
    type: "equation",
    propSchema: { ...defaultProps, latex: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const [draft, setDraft] = useState(block.props.latex);
      return (
        <Popover>
          <PopoverTrigger asChild>
            <div
              contentEditable={false}
              className="my-1 cursor-pointer rounded-[4px] px-2 py-3 text-center hover:bg-[var(--bg-hover)]"
              dangerouslySetInnerHTML={{
                __html: block.props.latex
                  ? renderKatex(block.props.latex, true)
                  : '<span style="color:var(--text-tertiary)">Add an equation</span>',
              }}
            />
          </PopoverTrigger>
          <PopoverContent className="w-[420px] p-3">
            <Textarea
              autoFocus
              rows={3}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="E = mc^2"
              className="font-mono text-[13px]"
            />
            <div
              className="my-2 rounded-[4px] bg-[var(--bg-hover)] p-3 text-center"
              dangerouslySetInnerHTML={{ __html: renderKatex(draft, true) }}
            />
            <Button
              size="sm"
              variant="primary"
              onClick={() => editor.updateBlock(block, { props: { latex: draft } } as any)}
            >
              Done
            </Button>
          </PopoverContent>
        </Popover>
      );
    },
  },
);

export const InlineEquation = createReactInlineContentSpec(
  {
    type: "inlineEquation",
    propSchema: { latex: { default: "" } },
    content: "none",
  },
  {
    render: ({ inlineContent }) => (
      <span
        className="rounded-[3px] px-1 hover:bg-[var(--bg-hover)]"
        dangerouslySetInnerHTML={{ __html: renderKatex(inlineContent.props.latex, false) }}
      />
    ),
  },
);

function PageMention({ id, label }: { id: string; label: string }) {
  const page = usePageRef(id);
  return (
    <a
      href={`/${id}`}
      className="inline-flex items-center gap-1 rounded-[3px] px-0.5 font-medium underline decoration-[var(--text-quaternary)] underline-offset-2 hover:bg-[var(--bg-hover)]"
    >
      <PageIcon icon={page?.icon} size={14} kind={page?.kind ?? "page"} />
      {page?.title || label || "Untitled"}
    </a>
  );
}

export const Mention = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: {
      kind: { default: "user", values: ["user", "page", "date"] },
      id: { default: "" },
      label: { default: "" },
      date: { default: "" },
      reminder: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ inlineContent }) => {
      const { kind, id, label, date } = inlineContent.props;
      if (kind === "date")
        return (
          <span className="rounded-[3px] px-1 text-[var(--text-secondary)] underline decoration-[var(--text-quaternary)] underline-offset-2 hover:bg-[var(--bg-hover)]">
            @{date ? new Date(date).toLocaleDateString("en-GB") : "date"}
          </span>
        );
      if (kind === "page") return <PageMention id={id} label={label} />;
      return (
        <span className="rounded-[3px] bg-[var(--bg-hover)] px-1 font-medium">
          @{label || "someone"}
        </span>
      );
    },
  },
);

export const SyncedBlock = createReactBlockSpec(
  {
    type: "syncedBlock",
    propSchema: {
      ...defaultProps,
      sourceBlockId: { default: "" },
      sourcePageId: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, contentRef }) => {
      const router = useRouter();
      const isCopy = !!block.props.sourcePageId;
      const [content, setContent] = useState<string>("");
      const [loading, setLoading] = useState(isCopy);

      useEffect(() => {
        if (!isCopy) return;
        apiGet<{ text: string }>(
          `/api/pages/${block.props.sourcePageId}/synced/${block.props.sourceBlockId}`,
        )
          .then((r) => setContent(r.text))
          .catch(() => setContent(""))
          .finally(() => setLoading(false));
      }, [block.props.sourcePageId, block.props.sourceBlockId, isCopy]);

      return (
        <div className="group relative my-1 rounded-[4px] p-1 transition-shadow hover:shadow-[0_0_0_1px_var(--danger)]">
          {isCopy ? (
            <div contentEditable={false}>
              {loading ? (
                <Loader2 size={14} className="animate-spin text-[var(--text-tertiary)]" />
              ) : (
                <p className="whitespace-pre-wrap text-[16px]">{content || "Synced content"}</p>
              )}
              <button
                type="button"
                className="easel-grip absolute right-1 top-1 flex items-center gap-1 rounded-[4px] bg-[var(--bg-primary)] px-1.5 py-0.5 text-[11px] text-[var(--danger)] shadow-[var(--shadow-card)]"
                onClick={() => router.push(`/${block.props.sourcePageId}`)}
              >
                <RefreshCw size={11} /> Edit in original
              </button>
            </div>
          ) : (
            <div ref={contentRef} />
          )}
        </div>
      );
    },
  },
);

export type ButtonActionSpec = {
  type: "insert_blocks" | "add_page" | "open_page" | "edit_property";
  [key: string]: any;
};

export const ActionButton = createReactBlockSpec(
  {
    type: "button",
    propSchema: {
      ...defaultProps,
      label: { default: "Click me" },
      actions: { default: "[]" },
      style: { default: "default", values: ["default", "primary"] },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const { toast } = useToast();
      const [running, setRunning] = useState(false);
      const actions: ButtonActionSpec[] = safeParse(block.props.actions);

      const run = async () => {
        setRunning(true);
        try {
          for (const action of actions) {
            if (action.type === "insert_blocks") {
              editor.insertBlocks(action.blocks ?? [], block, "after");
            } else if (action.type === "add_page") {
              await apiPost(`/api/databases/${action.databaseId}/rows`, {
                values: action.values ?? {},
              });
              toast("Page added");
            } else if (action.type === "open_page") {
              window.location.href = `/${action.pageId}`;
            } else if (action.type === "edit_property") {
              await apiPost(`/api/databases/${action.databaseId}/bulk-update`, {
                filter: action.filter ?? null,
                values: action.values ?? {},
              });
              toast("Properties updated");
            }
          }
          if (!actions.length) toast("This button has no actions yet");
        } catch (e) {
          toast((e as Error).message, { tone: "error" });
        } finally {
          setRunning(false);
        }
      };

      return (
        <div contentEditable={false} className="my-1">
          <Button
            variant={block.props.style === "primary" ? "primary" : "outline"}
            size="sm"
            onClick={run}
            disabled={running}
          >
            {running ? <Loader2 size={14} className="animate-spin" /> : null}
            {block.props.label}
          </Button>
        </div>
      );
    },
  },
);

const safeParse = (raw: unknown): any[] => {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export { renderKatex };

export const Divider = createReactBlockSpec(
  { type: "divider", propSchema: { ...defaultProps }, content: "none" },
  {
    render: () => (
      <div contentEditable={false} className="py-1.5">
        <hr className="border-t border-[var(--border-strong)]" />
      </div>
    ),
  },
);
