"use client";

import { useAi } from "@/ai/context";
import {
  IMAGE_SHAPES,
  type ImageShapeId,
  rememberImageModel,
  rememberedImageModel,
  requestImage,
} from "@/ai/image-client";
import { cn } from "@/lib/cn";
import { ApiError } from "@/lib/fetcher";
import { useImageReady, usePresence } from "@/lib/motion";
import { AiMark, AiPromptBox, type AiPromptBoxHandle, AiThinking, ModelPicker } from "@/ui/ai";
import { NoisePlaceholder } from "@/ui/ai/noise-placeholder";
import { FadeImage } from "@/ui/fade-image";
import { Copy, Image as ImageIcon, MoreHorizontal, Pencil, RefreshCw, Trash2 } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearFreshBlock, isFreshBlock, useEaselEditorContext } from "../blocks/editor-context";
import { undoBoundary } from "../insert-lines";

/**
 * An image block: a prompt, the model and shape it was asked of, and the picture it made. The
 * picture is a stored file like any upload, so it is shared, exported and published as an
 * image; the prompt and model stay with it, so it can be made again (Regenerate), changed (Edit
 * prompt), or tried with another model, without starting over. Nothing runs when someone only
 * looks at it: only Create and Regenerate cost anything.
 */

type Phase = "idle" | "prompt" | "running" | "error";

const shapeOf = (id: string) => IMAGE_SHAPES.find((s) => s.id === id) ?? IMAGE_SHAPES[1];

function failure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "internal" || error.code === "bad_response")
      return "The image couldn’t be made just now. Try again.";
    return error.message;
  }
  return "You appear to be offline. Check your connection and try again.";
}

function AiImageView({ block, editor }: { block: any; editor: any }) {
  const ai = useAi();
  const { pageId, userId, userName } = useEaselEditorContext();
  const { toast } = useToast();
  const editable = !!editor.isEditable;
  const canMake = editable && ai.can("images") && !!pageId;
  const props = block.props as Record<string, string>;
  const url = props.url || "";
  const prompt = props.prompt || "";
  const models = ai.models.image;
  const fresh = useRef(isFreshBlock(block.id));
  const [phase, setPhase] = useState<Phase>(() =>
    canMake && (fresh.current || (!url && !prompt)) ? "prompt" : "idle",
  );
  const [draft, setDraft] = useState(prompt);
  const [shape, setShape] = useState<ImageShapeId>(
    (IMAGE_SHAPES.some((s) => s.id === props.aspectRatio)
      ? props.aspectRatio
      : "16:9") as ImageShapeId,
  );
  // This block's own model, else the one last chosen anywhere in the workspace.
  const [model, setModelState] = useState<string | null>(() =>
    props.model && models.some((m) => m.id === props.model)
      ? props.model
      : rememberedImageModel(models, ai.models.defaultImage),
  );
  const setModel = (next: string | null) => {
    setModelState(next);
    rememberImageModel(next);
  };
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState("");
  /** When the current attempt started: part of what makes its placeholder its own. */
  const [startedAt, setStartedAt] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const box = useRef<AiPromptBoxHandle>(null);
  /** This attempt is drawn over a picture already there (Regenerate), not in an empty block. */
  const [over, setOver] = useState(false);
  const urlRef = useRef(url);
  urlRef.current = url;

  useEffect(() => {
    if (fresh.current) clearFreshBlock(block.id);
  }, [block.id]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (phase !== "prompt") setDraft(prompt);
  }, [prompt, phase]);

  const working = phase === "running";
  // A picture just made stays behind its noise until its pixels are in, then the noise fades off
  // it: the block never collapses while it loads, and the picture doesn't paint in strips.
  const ready = useImageReady(url || null);
  const drawing = working || (!!asked && !!url && !ready);
  const veil = usePresence(drawing, 160);

  const make = useCallback(
    async (text: string) => {
      const value = text.trim();
      if (!value || !pageId) return;
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setAsked(value);
      setOver(!!urlRef.current);
      setStartedAt(Date.now());
      setError(null);
      setProgress(null);
      setPhase("running");
      try {
        const image = await requestImage({
          pageId,
          prompt: value,
          aspectRatio: shape,
          model,
          signal: controller.signal,
          onProgress: (message) => {
            if (abort.current === controller) setProgress(message);
          },
        });
        if (abort.current !== controller) return;
        abort.current = null;
        if (!editor.getBlock(block.id)) return;
        undoBoundary(editor);
        try {
          editor.updateBlock(block.id, {
            props: {
              prompt: value,
              url: image.url,
              name: image.name,
              model: image.model,
              modelName: image.modelName,
              aspectRatio: shape,
              generatedAt: new Date().toISOString(),
              generatedBy: userId ?? "",
              generatedByName: userName ?? "",
            },
          });
        } finally {
          undoBoundary(editor);
        }
        if (image.fellBackFrom)
          toast(
            `${image.fellBackFrom.name} couldn’t make it, so this one is from ${image.modelName}.`,
          );
        setPhase("idle");
      } catch (caught) {
        if (abort.current !== controller) return;
        abort.current = null;
        if ((caught as Error)?.name === "AbortError") return;
        setError(failure(caught));
        setPhase("error");
      }
    },
    [pageId, shape, model, editor, block.id, userId, userName, toast],
  );

  const stop = () => {
    abort.current?.abort();
    abort.current = null;
    setPhase(url ? "idle" : "prompt");
    requestAnimationFrame(() => box.current?.focusEnd());
  };

  // Esc while it draws stops it.
  useEffect(() => {
    if (!working) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const editPrompt = () => {
    setDraft(prompt);
    setPhase("prompt");
  };

  const turnIntoImage = () => {
    if (!url) return;
    undoBoundary(editor);
    try {
      editor.replaceBlocks(
        [block.id],
        [
          {
            type: "image",
            props: { url, name: prompt.slice(0, 240) || props.name, textAlignment: "center" },
          },
        ],
      );
    } finally {
      undoBoundary(editor);
    }
  };

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      toast("Prompt copied");
    } catch {
      toast("Couldn’t copy the prompt", { tone: "error" });
    }
  };

  const current = shapeOf(working ? shape : props.aspectRatio || shape);
  const modelLabel = props.modelName || (props.model ? ai.modelName(props.model) : "");
  const showComposer = canMake && (phase === "prompt" || (phase === "error" && !url));
  const meta = useMemo(() => {
    const parts = [modelLabel, props.generatedByName ? `by ${props.generatedByName}` : ""];
    return parts.filter(Boolean).join(" · ");
  }, [modelLabel, props.generatedByName]);

  if (!url && !canMake && !working)
    return (
      <div className="ai-image-block ai-image-block--empty" contentEditable={false}>
        <ImageIcon size={16} />
        <span>
          {ai.can("images")
            ? "This AI image hasn’t been made yet."
            : "AI images are turned off in this workspace."}
        </span>
      </div>
    );

  return (
    <div
      className="ai-image-block"
      contentEditable={false}
      data-phase={phase}
      onMouseDown={(event) => {
        // Clicks inside work the block's own controls, not the editor's selection.
        if ((event.target as HTMLElement).closest("button, textarea, input, [role=menu]"))
          event.stopPropagation();
      }}
    >
      {url && (ready || over || !drawing) ? (
        <figure className={cn("ai-image-figure", drawing && "ai-image-figure--busy")}>
          <div className="ai-image-frame">
            <FadeImage src={url} alt={prompt || props.name || "AI image"} draggable={false} />
            {veil.mounted ? (
              <NoisePlaceholder
                seed={`${asked}@${startedAt}`}
                ratio={1}
                fill
                className={veil.state === "closed" ? "ai-noise--leaving" : undefined}
              >
                {working ? (
                  <AiThinking label={progress ?? `Making it again with ${ai.modelName(model)}`} />
                ) : null}
              </NoisePlaceholder>
            ) : null}
            {canMake && !drawing && phase !== "prompt" ? (
              <div className="ai-image-tools">
                <Tooltip label="Make it again from the same prompt">
                  <button type="button" className="ai-image-tool" onClick={() => void make(prompt)}>
                    <RefreshCw size={14} />
                    Regenerate
                  </button>
                </Tooltip>
                <button type="button" className="ai-image-tool" onClick={editPrompt}>
                  <Pencil size={14} />
                  Edit
                </button>
                <Menu>
                  <MenuTrigger asChild>
                    <button type="button" className="ai-image-tool" aria-label="Image options">
                      <MoreHorizontal size={15} />
                    </button>
                  </MenuTrigger>
                  <MenuContent align="end">
                    <MenuItem icon={<ImageIcon size={15} />} onSelect={turnIntoImage}>
                      Turn into a plain image
                    </MenuItem>
                    <MenuItem
                      icon={<Copy size={15} />}
                      onSelect={() => void copyPrompt()}
                      disabled={!prompt}
                    >
                      Copy prompt
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      icon={<Trash2 size={15} />}
                      destructive
                      onSelect={() => editor.removeBlocks([block.id])}
                    >
                      Delete
                    </MenuItem>
                  </MenuContent>
                </Menu>
              </div>
            ) : null}
          </div>
          {prompt && phase !== "prompt" ? (
            <figcaption className="ai-image-caption">
              <AiMark size={12} tone="current" />
              <span className="min-w-0 truncate">{prompt}</span>
              {meta ? <span className="ai-image-caption-meta">{meta}</span> : null}
            </figcaption>
          ) : null}
        </figure>
      ) : drawing ? (
        <NoisePlaceholder
          seed={`${asked}@${startedAt}`}
          ratio={current.w / current.h}
          className="ai-rise"
        >
          <AiThinking label={progress ?? `Creating image with ${ai.modelName(model)}`} />
          <p className="ai-image-placeholder-prompt">{asked}</p>
          {working ? (
            <button type="button" className="ai-block-action" onClick={stop}>
              <span className="h-[8px] w-[8px] rounded-[2px] bg-current" aria-hidden />
              Stop
            </button>
          ) : null}
        </NoisePlaceholder>
      ) : null}

      {phase === "error" && error ? (
        <div className="ai-writing-error ai-rise" role="alert">
          <AiMark size={15} tone="current" className="shrink-0 opacity-70" />
          <span className="min-w-0 flex-1 [text-wrap:pretty]">{error}</span>
          <button
            type="button"
            className="ai-writing-link"
            onClick={() => void make(asked || draft)}
          >
            Try again
          </button>
        </div>
      ) : null}

      {showComposer ? (
        <div className="ai-block-ask ai-rise">
          <AiPromptBox
            ref={box}
            flat
            value={draft}
            onChange={setDraft}
            onSubmit={(value) => void make(value)}
            onEscape={() => {
              if (url) {
                setDraft(prompt);
                setPhase("idle");
              } else box.current?.element?.blur();
            }}
            autoFocus={fresh.current || phase === "prompt"}
            placeholder="Describe the image: its subject, style and mood…"
            leading={<AiMark size={16} />}
            submitLabel={url ? "Make again" : "Create image"}
            footer={
              <>
                <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Shape">
                  {IMAGE_SHAPES.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={shape === option.id}
                      title={`${option.label} (${option.id})`}
                      className={cn("ai-ratio", shape === option.id && "ai-ratio--on")}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => setShape(option.id)}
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
                {models.length ? (
                  <ModelPicker
                    models={models}
                    value={model}
                    onChange={setModel}
                    side="bottom"
                    aria-label="Image model"
                  />
                ) : null}
              </>
            }
          />
        </div>
      ) : null}
    </div>
  );
}

export const AiImageBlock = createReactBlockSpec(
  {
    type: "aiImage",
    propSchema: {
      ...defaultProps,
      prompt: { default: "" },
      model: { default: "" },
      modelName: { default: "" },
      aspectRatio: { default: "16:9" },
      url: { default: "" },
      name: { default: "" },
      generatedAt: { default: "" },
      generatedBy: { default: "" },
      generatedByName: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <AiImageView block={block} editor={editor} />,
  },
);
