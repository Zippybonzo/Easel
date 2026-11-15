"use client";

import { useAi } from "@/ai/context";
import { ApiError, api } from "@/lib/fetcher";
import { cn } from "@/lib/cn";
import { AiMark, AiPromptBox, type AiPromptBoxHandle, AiThinking, ModelPicker } from "@/ui/ai";
import { Check, CornerDownRight, RotateCcw, X } from "@/ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { undoBoundary } from "../insert-lines";
import type { Awareness } from "y-protocols/awareness";
import type { AiOpenRequest } from "./controller";
import { clearAiCursor, newSessionKey, showAiCursorAt } from "./live";

/**
 * "AI image" and "Edit with AI". The prompt sits where the picture will go; while it is being
 * made a placeholder of the chosen shape holds the space, and the finished picture becomes an
 * ordinary image block (caption, resizing and alignment all work) with the prompt as its alt
 * text. Editing shows the picture before and after, and replaces it only when accepted.
 */

export const IMAGE_RATIOS = [
  { id: "1:1", label: "Square", w: 1, h: 1 },
  { id: "16:9", label: "Wide", w: 16, h: 9 },
  { id: "4:3", label: "Landscape", w: 4, h: 3 },
  { id: "3:4", label: "Portrait", w: 3, h: 4 },
  { id: "9:16", label: "Tall", w: 9, h: 16 },
] as const;
type RatioId = (typeof IMAGE_RATIOS)[number]["id"];

type Generated = { fileId: string; url: string; name: string };

type Phase = "prompt" | "running" | "done" | "error";

const altFrom = (prompt: string) => prompt.trim().replace(/\s+/g, " ").slice(0, 240);

function errorMessage(error: unknown): { code: string; message: string } {
  if (error instanceof ApiError) {
    if (error.code === "internal" || error.code === "bad_response")
      return { code: error.code, message: "The image couldn’t be made just now. Try again." };
    return { code: error.code, message: error.message };
  }
  if ((error as Error)?.name === "AbortError") return { code: "aborted", message: "" };
  return {
    code: "network",
    message: "You appear to be offline. Check your connection and try again.",
  };
}

export function ImagePanel({
  editor,
  pageId,
  request,
  onClose,
  awareness,
}: {
  editor: any;
  pageId: string;
  request: Extract<AiOpenRequest, { mode: "image" | "image-edit" }>;
  onClose: (restore: boolean) => void;
  awareness: Awareness | null;
}) {
  const ai = useAi();
  const editing = request.mode === "image-edit";
  const original = editing ? editor.getBlock(request.blockId) : null;
  const models = useMemo(
    () => (editing ? ai.models.image.filter((m) => m.vision && m.imageOut) : ai.models.image),
    [ai.models.image, editing],
  );
  const [model, setModel] = useState<string | null>(
    models.find((m) => m.id === ai.models.defaultImage)?.id ?? models[0]?.id ?? null,
  );
  const [prompt, setPrompt] = useState(request.mode === "image" ? (request.prompt ?? "") : "");
  const [ratio, setRatio] = useState<RatioId>("16:9");
  const [phase, setPhase] = useState<Phase>("prompt");
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [result, setResult] = useState<Generated | null>(null);
  const [asked, setAsked] = useState("");
  const box = useRef<AiPromptBoxHandle>(null);
  const abort = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const cursorKey = useRef(newSessionKey());
  const anchorId = request.mode === "image" ? request.target.blockId : request.blockId;
  useEffect(
    () => () => {
      abort.current?.abort();
      clearAiCursor(awareness, cursorKey.current);
    },
    [awareness],
  );

  const place = useCallback(
    (image: Generated, text: string) => {
      const block = {
        type: "image",
        props: { url: image.url, name: altFrom(text), caption: "", textAlignment: "center" },
      };
      undoBoundary(editor);
      try {
        if (request.mode === "image") {
          const anchor = editor.getBlock(request.target.blockId);
          if (!anchor) return false;
          const inserted =
            request.target.empty && Array.isArray(anchor.content) && !anchor.content.length
              ? editor.replaceBlocks([anchor.id], [block]).insertedBlocks
              : editor.insertBlocks([block], anchor.id, "after");
          const last = inserted[inserted.length - 1];
          if (last) {
            const next = editor.getNextBlock?.(last);
            if (!next) editor.insertBlocks([{ type: "paragraph" }], last.id, "after");
          }
          return true;
        }
        return false;
      } finally {
        undoBoundary(editor);
      }
    },
    [editor, request],
  );

  const generate = useCallback(
    async (text: string) => {
      const value = text.trim();
      if (!value) return;
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setAsked(value);
      setError(null);
      setPhase("running");
      showAiCursorAt(editor, awareness, anchorId, cursorKey.current);
      try {
        const { image } = await api<{ image: Generated }>("/api/ai/image", {
          method: "POST",
          json: {
            pageId,
            prompt: value,
            aspectRatio: editing ? undefined : ratio,
            model,
            referenceFileId: editing ? fileIdOf(original?.props?.url) : undefined,
          },
          signal: controller.signal,
        });
        if (abort.current !== controller) return;
        abort.current = null;
        clearAiCursor(awareness, cursorKey.current);
        if (editing) {
          setResult(image);
          setPhase("done");
          return;
        }
        if (place(image, value)) onClose(false);
        else {
          setPhase("error");
          setError({ code: "gone", message: "The line this image was for has been removed." });
        }
      } catch (caught) {
        if (abort.current !== controller) return;
        abort.current = null;
        clearAiCursor(awareness, cursorKey.current);
        const failure = errorMessage(caught);
        if (failure.code === "aborted") return;
        setPhase("error");
        setError(failure);
      }
    },
    [editing, model, onClose, original, pageId, place, ratio, awareness, anchorId, editor],
  );

  const stop = () => {
    clearAiCursor(awareness, cursorKey.current);
    abort.current?.abort();
    abort.current = null;
    setPhase("prompt");
    requestAnimationFrame(() => box.current?.focusEnd());
  };

  const acceptEdit = (placement: "replace" | "insert") => {
    if (!result || !original) return;
    const current = editor.getBlock(original.id);
    if (!current) {
      setError({ code: "gone", message: "The original image has been removed." });
      setPhase("error");
      return;
    }
    undoBoundary(editor);
    try {
      if (placement === "replace")
        editor.updateBlock(current.id, { props: { url: result.url, name: altFrom(asked) } });
      else
        editor.insertBlocks(
          [
            {
              type: "image",
              props: {
                url: result.url,
                name: altFrom(asked),
                textAlignment: current.props?.textAlignment ?? "center",
                previewWidth: current.props?.previewWidth,
              },
            },
          ],
          current.id,
          "after",
        );
    } finally {
      undoBoundary(editor);
    }
    onClose(false);
  };

  // Esc while making the picture stops it; afterwards it closes the panel.
  useEffect(() => {
    if (phase !== "running") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  useEffect(() => {
    if (phase === "done") root.current?.querySelector<HTMLButtonElement>("[data-primary]")?.focus();
  }, [phase]);

  const shape = IMAGE_RATIOS.find((r) => r.id === ratio) ?? IMAGE_RATIOS[1];
  const working = phase === "running";

  return (
    <div
      ref={root}
      className="ai-writing ai-image-panel"
      data-phase={phase}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (phase === "done" && event.key === "Escape") {
          event.preventDefault();
          onClose(false);
        }
      }}
    >
      {editing && original ? (
        <div className="ai-image-compare ai-rise">
          <figure>
            <img src={original.props?.url} alt={original.props?.name || "Original image"} />
            <figcaption>Before</figcaption>
          </figure>
          {phase === "running" || phase === "done" ? (
            <figure>
              {result && phase === "done" ? (
                <img src={result.url} alt={altFrom(asked)} className="ai-rise" />
              ) : (
                <div className="ai-image-placeholder" style={{ aspectRatio: "1 / 1" }}>
                  <div className="ai-progress absolute inset-x-0 top-0" aria-hidden />
                  <AiThinking label="Editing image" />
                </div>
              )}
              <figcaption>After</figcaption>
            </figure>
          ) : null}
        </div>
      ) : working ? (
        <div
          className="ai-image-placeholder ai-rise"
          style={{ aspectRatio: `${shape.w} / ${shape.h}` }}
          aria-busy
        >
          <div className="ai-progress absolute inset-x-0 top-0" aria-hidden />
          <AiThinking label="Creating image" />
          <p className="ai-image-placeholder-prompt">{asked}</p>
        </div>
      ) : null}

      {phase === "error" && error ? (
        <div className="ai-writing-error ai-rise" role="alert">
          <AiMark size={15} tone="current" className="shrink-0 opacity-70" />
          <span className="min-w-0 flex-1 [text-wrap:pretty]">{error.message}</span>
          {error.code !== "ai_over_budget" && asked ? (
            <button type="button" className="ai-writing-link" onClick={() => void generate(asked)}>
              Try again
            </button>
          ) : null}
          <button type="button" className="ai-writing-link" onClick={() => onClose(true)}>
            Close
          </button>
        </div>
      ) : null}

      {phase === "done" && editing ? (
        <div className="ai-writing-actions ai-rise">
          <button
            type="button"
            data-primary
            className="ai-writing-action ai-writing-action--primary"
            onClick={() => acceptEdit("replace")}
          >
            <Check size={14} />
            Replace
          </button>
          <button type="button" className="ai-writing-action" onClick={() => acceptEdit("insert")}>
            <CornerDownRight size={14} />
            Insert below
          </button>
          <button type="button" className="ai-writing-action" onClick={() => void generate(asked)}>
            <RotateCcw size={14} />
            Try again
          </button>
          <button type="button" className="ai-writing-action" onClick={() => onClose(false)}>
            <X size={14} />
            Discard
          </button>
        </div>
      ) : (
        <div className="ai-writing-prompt">
          <AiPromptBox
            ref={box}
            value={working ? asked : prompt}
            onChange={setPrompt}
            onSubmit={(value) => void generate(value)}
            onStop={stop}
            onEscape={() => onClose(true)}
            onKeyDown={(event) => {
              if (event.key === "Backspace" && !prompt && !working) {
                event.preventDefault();
                onClose(true);
              }
            }}
            working={working}
            autoFocus
            placeholder={editing ? "Describe the change…" : "Describe the image…"}
            leading={<AiMark size={16} working={working} />}
            submitLabel={editing ? "Edit image" : "Create image"}
            footer={
              <>
                {!editing ? (
                  <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Shape">
                    {IMAGE_RATIOS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={ratio === option.id}
                        title={`${option.label} (${option.id})`}
                        disabled={working}
                        className={cn("ai-ratio", ratio === option.id && "ai-ratio--on")}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setRatio(option.id)}
                      >
                        <span
                          className="ai-ratio-shape"
                          style={{
                            width: option.w >= option.h ? 14 : (14 * option.w) / option.h,
                            height: option.h >= option.w ? 14 : (14 * option.h) / option.w,
                          }}
                          aria-hidden
                        />
                        <span className="ai-ratio-label">{option.id}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {models.length > 1 ? (
                  <ModelPicker
                    models={models}
                    value={model}
                    onChange={setModel}
                    disabled={working}
                    side="bottom"
                    aria-label="Image model"
                  />
                ) : null}
              </>
            }
          />
        </div>
      )}
    </div>
  );
}

/** The file id inside an `/api/files/<id>` link, or null for anything else. */
export function fileIdOf(url: unknown): string | null {
  const match = /^\/api\/files\/([0-9A-HJKMNP-TV-Z]{26})(?:[/?#]|$)/.exec(String(url ?? ""));
  return match?.[1] ?? null;
}
