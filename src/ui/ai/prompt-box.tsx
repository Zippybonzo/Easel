"use client";

import { cn } from "@/lib/cn";
import { ArrowUp } from "@/ui/icons";
import {
  type KeyboardEvent,
  type ReactNode,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { PromptOrbit } from "./prompt-orbit";

/**
 * The prompt every AI surface uses: the agent, the editor's inline ask, AI blocks, embedded
 * agents, autofill prompts. One component so they all grow, submit, stop and glow the same way.
 *
 *   Enter sends, Shift+Enter breaks the line, Escape calls onEscape (or blurs).
 *   While `working`, the send button becomes Stop and the box keeps its glow.
 */

export type AiPromptBoxHandle = {
  focus: () => void;
  /** Puts the caret at the end, for after a starter or a recalled prompt is filled in. */
  focusEnd: () => void;
  element: HTMLTextAreaElement | null;
};

export type AiPromptBoxProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onStop?: () => void;
  onEscape?: () => void;
  /** Called for keys the box does not handle itself (arrow keys for a suggestion list, "/"). */
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  working?: boolean;
  /** Keep sending available while `working` (a message the agent reads mid-reply). */
  sendWhileWorking?: boolean;
  disabled?: boolean;
  /** Keep the box editable but hold sending (offline, over budget): nothing typed is lost. */
  sendDisabled?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  /** Rows the box starts at and the most it grows to before scrolling. */
  minRows?: number;
  maxRows?: number;
  /** Above the text: context chips ("This page", an attached selection). */
  header?: ReactNode;
  /** Bottom left: the model picker, mode toggles, attach. */
  footer?: ReactNode;
  /** Before the text on the same line: the AI mark in compact, single-line uses. */
  leading?: ReactNode;
  /** No floating shadow: for a prompt set into a card or a panel rather than hovering. */
  flat?: boolean;
  /** Send with nothing typed (a block whose prompt is already saved). */
  allowEmpty?: boolean;
  submitLabel?: string;
  className?: string;
  "aria-label"?: string;
  /** A list the box drives with the arrow keys (a command menu), for assistive tech. */
  "aria-controls"?: string;
  "aria-activedescendant"?: string;
};

const LINE_HEIGHT = 21;

export const AiPromptBox = forwardRef<AiPromptBoxHandle, AiPromptBoxProps>(function AiPromptBox(
  {
    value,
    onChange,
    onSubmit,
    onStop,
    onEscape,
    onKeyDown,
    working = false,
    sendWhileWorking = false,
    disabled = false,
    sendDisabled = false,
    placeholder = "Ask anything…",
    autoFocus,
    minRows = 1,
    maxRows = 8,
    header,
    footer,
    leading,
    flat,
    allowEmpty,
    submitLabel = "Send",
    className,
    "aria-label": ariaLabel,
    "aria-controls": ariaControls,
    "aria-activedescendant": ariaActive,
  },
  ref,
) {
  const area = useRef<HTMLTextAreaElement>(null);
  // IME composition (Japanese, Chinese, Korean…) confirms with Enter; that must not send.
  const composing = useRef(false);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => area.current?.focus(),
      focusEnd: () => {
        const el = area.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      },
      get element() {
        return area.current;
      },
    }),
    [],
  );

  const resize = useCallback(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    const max = maxRows * LINE_HEIGHT;
    el.style.height = `${Math.min(max, Math.max(minRows * LINE_HEIGHT, el.scrollHeight))}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, [minRows, maxRows]);

  useLayoutEffect(resize, [resize, value]);

  useEffect(() => {
    if (!autoFocus) return;
    // After the surrounding popover or panel has finished mounting, so focus is not stolen back.
    // A box that opens with words in it puts the caret after them, ready to add more.
    const id = requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => cancelAnimationFrame(id);
  }, [autoFocus]);

  const canSend =
    !disabled &&
    !sendDisabled &&
    (!working || sendWhileWorking) &&
    (allowEmpty || value.trim().length > 0);
  // Typing while it works turns the stop button into send; clearing the box brings stop back.
  const sending = working && sendWhileWorking && value.trim().length > 0;

  const submit = () => {
    if (!canSend) return;
    onSubmit(value.trim());
  };

  // A one-line prompt (the AI mark before it, no controls under it) keeps its button on the
  // same line, as an inline command field does, rather than giving it a row of its own.
  const inline = !!leading && !footer;

  // Stop and Send are the same element, so its fill eases from one to the other while the
  // icon inside swaps in (.ai-swap).
  const button =
    working && onStop && !sending ? (
      <button
        type="button"
        onClick={onStop}
        aria-label="Stop"
        title="Stop (Esc)"
        className="easel-press flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-primary)] outline-none hover:opacity-85 focus-visible:shadow-[var(--shadow-focus)]"
      >
        <span className="ai-swap h-[9px] w-[9px] rounded-[2px] bg-current" aria-hidden />
      </button>
    ) : (
      <button
        type="button"
        onClick={submit}
        disabled={!canSend}
        aria-label={submitLabel}
        title={`${submitLabel} (Enter)`}
        className={cn(
          "easel-press flex h-7 w-7 shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,color,transform] duration-(--dur-hover) focus-visible:shadow-[var(--shadow-focus)]",
          canSend
            ? "bg-[var(--ai-fill)] text-white hover:bg-[var(--ai-fill-hover)]"
            : "bg-[var(--bg-hover)] text-[var(--text-tertiary)]",
        )}
      >
        <ArrowUp size={15} strokeWidth={2.4} className="ai-swap" />
      </button>
    );

  return (
    <div
      className={cn("ai-prompt", className)}
      data-working={working || undefined}
      data-flat={flat || undefined}
      data-inline={inline || undefined}
    >
      {header ? (
        <div className="flex flex-wrap items-center gap-1 px-3 pt-2.5">{header}</div>
      ) : null}
      <div
        className={cn(
          "flex items-start gap-2 px-3",
          inline ? "py-[7px] pr-[7px]" : "pt-2.5 pb-1.5",
        )}
      >
        {leading ? (
          <div className={cn("flex shrink-0 items-center", inline ? "h-7" : "h-[21px]")}>
            {leading}
          </div>
        ) : null}
        <textarea
          ref={area}
          // The box draws the focus state (its glow), so the field opts out of the usual ring.
          data-bare=""
          rows={minRows}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          aria-label={ariaLabel ?? placeholder}
          aria-controls={ariaControls}
          aria-activedescendant={ariaActive}
          aria-autocomplete={ariaControls ? "list" : undefined}
          className={cn("easel-scroll min-w-0 flex-1 text-[14px]", inline && "py-[3.5px]")}
          onChange={(event) => onChange(event.target.value)}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.defaultPrevented) return;
            if (event.key === "Enter" && !event.shiftKey && !composing.current) {
              if (event.nativeEvent.isComposing) return;
              event.preventDefault();
              submit();
            } else if (event.key === "Escape") {
              event.stopPropagation();
              if (working && onStop) onStop();
              else if (onEscape) onEscape();
              else area.current?.blur();
            }
          }}
        />
        {inline ? <div className="flex shrink-0 self-end">{button}</div> : null}
      </div>
      {inline ? null : (
        <div className="flex items-center gap-1 px-2 pb-2">
          {/* One line whatever the width: on a phone the controls scroll sideways rather than
              wrapping into each other and the send button. The padding gives their focus rings
              room inside the scroller, which would otherwise clip them. */}
          <div className="easel-scroll -m-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto whitespace-nowrap p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
            {footer}
          </div>
          {button}
        </div>
      )}
      <PromptOrbit working={working} />
    </div>
  );
});
