"use client";

import { createTypewriter, streamAi } from "@/ai/client";
import { useAi } from "@/ai/context";
import { openAgent } from "@/ai/open";
import { cn } from "@/lib/cn";
import { ApiError } from "@/lib/fetcher";
import { scrollBehavior } from "@/lib/motion";
import { AiMark, AiPromptBox, type AiPromptBoxHandle, AiThinking } from "@/ui/ai";
import { ArrowLeft, ChevronRight } from "@/ui/icons";
import { TextSelection } from "@tiptap/pm/state";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Awareness } from "y-protocols/awareness";
import { liveView } from "../live-view";
import {
  FORMAT_LABELS,
  INSERTS_BELOW,
  MAX_SELECTION_CHARS,
  SHAPE_LABELS,
  TONE_LABELS,
} from "./actions";
import type { Placement } from "./apply";
import { cleanResult } from "./clean";
import {
  type Command,
  browserLanguages,
  caretCommands,
  filterCommands,
  languageCommands,
  namesCommand,
  recentCommands,
  reformatCommands,
  resultCommands,
  selectionCommands,
  toneCommands,
} from "./commands";
import { type AiTarget, pageText, surroundingText, textBefore, todayText } from "./context";
import type { RunSpec } from "./controller";
import { LiveWriter } from "./live";
import { aiSessionOf } from "./plugin";

/**
 * The writing tools' one surface: the prompt and its commands, then the result streaming in
 * where it will live, then what to do with it. Rendered into a host under the selection (or in
 * place of the empty line being drafted on) by the AI layer.
 *
 * The answer is written into the shared page as it arrives (see ./live.ts), marked as pending
 * for everyone with an AI caret at its end, and settled by Keep or Replace (one undo step with
 * the writing) or removed by Discard.
 */

type Phase = "prompt" | "running" | "done" | "error";
type Submenu = "root" | "tone" | "translate" | "reformat";

export type WritingPanelProps = {
  editor: any;
  pageId: string;
  target: AiTarget;
  initialRun?: RunSpec;
  initialPrompt?: string;
  onClose: (restore: boolean) => void;
  /** Opens a different AI surface at the same spot (an image prompt, an AI block). */
  onSwitch: (to: "image" | "aiBlock") => void;
  awareness: Awareness | null;
  /** The panel follows the last block written, so it always sits under the answer. */
  onAnchor: (blockId: string | null) => void;
};

/** How often streamed text is written into the shared document. */
const WRITE_EVERY_MS = 90;

const RUN_LABELS: Record<string, string> = {
  improve: "Improving writing",
  fix: "Fixing spelling and grammar",
  shorter: "Making it shorter",
  longer: "Making it longer",
  simplify: "Simplifying",
  explain: "Explaining",
  summarize: "Summarising",
  action_items: "Finding action items",
  continue: "Writing",
  summarize_page: "Summarising the page",
  action_items_page: "Finding action items",
};

/** The line the action-item prompts ask for when there are none (see `src/server/ai/writing.ts`). */
const NO_ACTION_ITEMS = /^(?:[-*]\s*)?no action items(?: were)? found\.?$/i;

function runLabel(spec: RunSpec): string {
  if (spec.action === "tone")
    return `Making it ${TONE_LABELS[spec.tone ?? "professional"].toLowerCase()}`;
  if (spec.action === "translate") return `Translating to ${spec.language ?? "English"}`;
  if (spec.action === "reformat" && spec.format)
    return `Reformatting ${FORMAT_LABELS[spec.format].toLowerCase()}`;
  if (spec.instruction) return spec.instruction;
  return RUN_LABELS[spec.action] ?? "Writing";
}

function friendlyError(error: unknown): { code: string; message: string } {
  if (error instanceof ApiError) {
    if (error.code === "internal" || error.code === "upstream_failed")
      return { code: error.code, message: "Something went wrong. Try again." };
    return { code: error.code, message: error.message };
  }
  return { code: "internal", message: "Something went wrong. Try again." };
}

const PROVIDER_FAILURE = "The AI model didn’t answer. Try again in a moment.";

// ---------------------------------------------------------------------------------------------
// Recent instructions: what someone typed themselves, offered again at the top of the menu.

const RECENT_KEY = "easel:ai-recent-prompts";
const RECENT_MAX = 3;
export type RecentKind = "selection" | "caret";

function loadRecent(kind: RecentKind): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "{}") as Record<string, unknown>;
    const list = raw[kind];
    return Array.isArray(list)
      ? list.filter((p): p is string => typeof p === "string").slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

export function rememberRecent(kind: RecentKind, prompt: string) {
  const value = prompt.trim();
  if (value.length < 3 || value.length > 300) return;
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "{}") as Record<string, unknown>;
    const list = Array.isArray(raw[kind]) ? (raw[kind] as unknown[]) : [];
    const next = [value, ...list.filter((p) => p !== value)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify({ ...raw, [kind]: next }));
  } catch {}
}

/** A follow-up picked from a submenu once there is a result: it reworks that result. */
function asRefinement(spec: RunSpec): RunSpec {
  if (spec.action === "tone" && spec.tone)
    return {
      action: "refine",
      instruction: `Change the tone to ${TONE_LABELS[spec.tone].toLowerCase()}.`,
    };
  if (spec.action === "translate" && spec.language)
    return { action: "refine", instruction: `Translate it into ${spec.language}.` };
  if (spec.action === "reformat" && spec.format)
    return {
      action: "refine",
      instruction: `Reformat it ${FORMAT_LABELS[spec.format].toLowerCase()}, keeping every fact.`,
    };
  return { action: "refine", instruction: spec.instruction ?? "" };
}

export function WritingPanel({
  editor,
  pageId,
  target,
  initialRun,
  initialPrompt,
  onClose,
  onSwitch,
  awareness,
  onAnchor,
}: WritingPanelProps) {
  const ai = useAi();
  const [phase, setPhase] = useState<Phase>("prompt");
  const [query, setQuery] = useState(initialPrompt ?? "");
  const [submenu, setSubmenu] = useState<Submenu>("root");
  const [shape, setShape] = useState<RunSpec["shape"]>();
  const [active, setActive] = useState(0);
  const [text, setText] = useState("");
  const writer = useRef<LiveWriter | null>(null);
  /** What was typed for the run in flight, given back if it is stopped before writing. */
  const lastAsked = useRef("");
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [stopped, setStopped] = useState<"stop" | "length" | null>(null);
  const [lastRun, setLastRun] = useState<RunSpec | null>(null);
  /** The run that decides where the result goes (refinements keep the first one's). */
  const [baseRun, setBaseRun] = useState<RunSpec | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const prompt = useRef<AiPromptBoxHandle>(null);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const abort = useRef<AbortController | null>(null);
  const following = useRef(true);
  const selection = target.kind === "selection" ? target : null;

  /** What this run has streamed so far, raw. */
  const textRef = useRef("");
  /** A draft being continued: it stays as written, and the new part is cleaned on its own. */
  const keptRef = useRef("");
  const resultOf = useCallback(
    (raw: string, partial: boolean) => {
      const fresh = cleanResult(raw, { partial, source: selection?.text });
      const kept = keptRef.current;
      if (!kept) return fresh;
      return fresh.trim() ? `${kept}\n\n${fresh}` : kept;
    },
    [selection?.text],
  );

  // ---------------------------------------------------------------------------------------
  // Menu

  const menuContext = useMemo(() => {
    let canContinue = false;
    let pageHasText = false;
    if (target.kind === "caret") {
      try {
        canContinue = !!textBefore(editor, target.blockId, 400).trim();
        pageHasText = !!pageText(editor, { max: 200 }).trim();
      } catch {}
    }
    return {
      canContinue,
      pageHasText,
      agent: ai.can("agent"),
      images: ai.can("images"),
      blocks: ai.can("blocks"),
    };
  }, [editor, target, ai]);

  const languages = useMemo(() => languageCommands(browserLanguages()), []);
  const recentKind: RecentKind = selection ? "selection" : "caret";
  const [recent] = useState(() => loadRecent(recentKind));

  const primary: Placement =
    target.kind === "caret"
      ? "insert"
      : baseRun && INSERTS_BELOW.has(baseRun.action)
        ? "insert"
        : "replace";

  const commands = useMemo<Command[]>(() => {
    if (submenu === "tone") return filterCommands(toneCommands(), query);
    if (submenu === "reformat") return filterCommands(reformatCommands(), query);
    if (submenu === "translate") return filterCommands(languages, query);
    const typed = query.trim();
    const askRow = (run: RunSpec): Command => ({
      key: "ask",
      label: typed,
      group: "",
      icon: <AiMark size={16} tone="current" />,
      run,
    });
    if (phase === "done") {
      const base = resultCommands({ selection: !!selection, primary, canRetry: !!lastRun });
      if (!typed) return base;
      const ask = askRow({ action: "refine", instruction: typed });
      const matches = filterCommands(base, typed);
      return namesCommand(base, typed) ? [...matches, ask] : [ask, ...matches];
    }
    // With a lead-in typed ("Write a blog post about …"), the list has nothing more to offer.
    if (shape) return [];
    const base = selection ? selectionCommands(menuContext) : caretCommands(menuContext);
    const recents = recentCommands(
      recent.filter((p) => p !== typed),
      !!selection,
    );
    if (!typed) return [...recents, ...base];
    const ask = askRow(
      selection
        ? { action: "custom", instruction: typed }
        : { action: "draft", instruction: typed },
    );
    const matches = filterCommands([...recents, ...base], typed);
    // A word that names a command ("fix", "tone") picks it; anything longer is an instruction.
    return namesCommand(base, typed) ? [...matches, ask] : [ask, ...matches];
  }, [submenu, query, languages, selection, menuContext, shape, phase, primary, lastRun, recent]);

  // New results start from the top.
  const signature = commands.map((c) => c.key).join("|");
  const [seen, setSeen] = useState(signature);
  if (seen !== signature) {
    setSeen(signature);
    setActive(0);
  }

  // ---------------------------------------------------------------------------------------
  // Running

  const stopStream = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = null;
  }, []);

  /** Writes what has arrived so far into the page and moves the AI caret to its end. */
  const flush = useCallback(
    (final: boolean, complete = final) => {
      if (flushTimer.current) clearTimeout(flushTimer.current);
      flushTimer.current = null;
      const live = writer.current;
      if (!live) return;
      // Stopped early, the answer is still partial: an unfinished lead-in stays held back.
      const markdown = resultOf(textRef.current, !complete);
      if (!markdown.trim()) return;
      if (!live.write(markdown)) {
        stopStream();
        setPhase("error");
        setError({ code: "gone", message: "The place this was being written to was removed." });
        return;
      }
      if (final) live.idle();
      else live.showCursor(true);
      onAnchor(live.lastId);
    },
    [onAnchor, stopStream, resultOf],
  );

  const scheduleFlush = useCallback(() => {
    if (flushTimer.current) return;
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null;
      flush(false);
    }, WRITE_EVERY_MS);
  }, [flush]);

  // Leaving with an answer still undecided leaves it on the page as pending: anyone who can
  // edit can keep or remove it (the orphan chip), and the undo window is closed.
  useEffect(
    () => () => {
      stopStream();
      writer.current?.finish();
    },
    [stopStream],
  );

  const run = useCallback(
    async (
      spec: RunSpec,
      options: {
        refine?: boolean;
        /** "Continue writing" a draft: what is written stays, and the next part follows it. */
        append?: string;
      } = {},
    ) => {
      stopStream();
      setError(null);
      setNotice(null);
      setStopped(null);
      const previous = options.refine ? resultOf(textRef.current, false) : undefined;
      keptRef.current = options.append ?? "";
      const body: Record<string, unknown> = {
        pageId,
        action: spec.action,
        tone: spec.tone,
        format: spec.format,
        language: spec.language,
        shape: spec.shape,
        instruction: spec.instruction,
        previous,
        today: todayText(),
      };
      if (selection) {
        const understanding = ["explain", "summarize", "action_items"].includes(spec.action);
        if (selection.text.length > MAX_SELECTION_CHARS && !understanding && !options.refine) {
          setPhase("error");
          setError({
            code: "too_long",
            message:
              "That’s more text than AI can rework at once, about 4,000 words. Select less and try again.",
          });
          return;
        }
        body.selection = selection.text.slice(0, MAX_SELECTION_CHARS);
        body.context = surroundingText(editor, selection.blockIds);
      } else if (target.kind === "caret") {
        if (options.append)
          body.before = `${textBefore(editor, target.blockId)}\n\n${options.append}`.trim();
        else if (spec.action === "continue") body.before = textBefore(editor, target.blockId);
        else if (spec.action === "summarize_page" || spec.action === "action_items_page")
          body.context = pageText(editor);
        else body.context = textBefore(editor, target.blockId);
      }
      if (options.refine) {
        body.action = "refine";
        body.instruction = spec.instruction;
      }
      if (!options.refine && !options.append) setBaseRun(spec);
      setLastRun(spec);
      if (!writer.current) {
        writer.current = new LiveWriter({ editor, awareness, target });
        writer.current.begin();
      } else if (!options.append) writer.current.clear();
      if (!options.append) onAnchor(null);
      setPhase("running");
      lastAsked.current =
        spec.action === "refine" || options.append ? "" : (spec.instruction ?? "");
      setQuery("");
      setShape(undefined);
      setSubmenu("root");
      textRef.current = "";
      setText("");
      // Continuing failed: what was there before is put back as it was, still to keep.
      const keepPrevious = (message: string) => {
        textRef.current = "";
        setText("");
        flush(true);
        setNotice(message);
        setPhase("done");
      };
      following.current = true;
      const controller = new AbortController();
      abort.current = controller;
      const typewriter = createTypewriter((chunk) => {
        if (abort.current !== controller) return;
        textRef.current += chunk;
        setText(textRef.current);
        scheduleFlush();
      });
      try {
        const outcome = await streamAi("/api/ai/write", body, {
          signal: controller.signal,
          onEvent: (event) => {
            if (event.t === "text") typewriter.push(event.v);
          },
        });
        if (abort.current !== controller) return;
        if (outcome.finish === "error" && options.append) {
          typewriter.flush();
          stopStream();
          keepPrevious(
            outcome.error?.message && !["internal", "upstream_failed"].includes(outcome.error.code)
              ? outcome.error.message
              : PROVIDER_FAILURE,
          );
          return;
        }
        if (outcome.finish === "error") {
          typewriter.flush();
          stopStream();
          writer.current?.clear();
          writer.current?.idle();
          onAnchor(null);
          setText("");
          setPhase("error");
          setError({
            code: outcome.error?.code ?? "internal",
            message:
              ["internal", "upstream_failed"].includes(outcome.error?.code ?? "") ||
              !outcome.error?.message
                ? PROVIDER_FAILURE
                : outcome.error.message,
          });
          setQuery(lastAsked.current);
          return;
        }
        await typewriter.done();
        if (abort.current !== controller) return;
        abort.current = null;
        textRef.current = outcome.text;
        flush(true);
        if (options.append && !cleanResult(outcome.text).trim()) {
          keepPrevious("AI had nothing more to add.");
          return;
        }
        const written = resultOf(textRef.current, false).trim();
        if (!written) {
          setPhase("error");
          setError({
            code: "empty",
            message: "AI didn’t write anything for that. Try rewording it.",
          });
          return;
        }
        // "Nothing to do" is an answer for the person, not text for their page: take the line
        // back out rather than leave it pending for them to discard.
        if (
          (spec.action === "action_items" || spec.action === "action_items_page") &&
          NO_ACTION_ITEMS.test(written)
        ) {
          writer.current?.clear();
          writer.current?.idle();
          onAnchor(null);
          setText("");
          setPhase("error");
          setError({
            code: "empty",
            message:
              spec.action === "action_items"
                ? "There are no action items in the selection."
                : "There are no action items on this page.",
          });
          return;
        }
        if (outcome.finish === "length") setStopped("length");
        setPhase("done");
      } catch (caught) {
        typewriter.flush();
        if (abort.current !== controller) return;
        stopStream();
        if (options.append) {
          keepPrevious(friendlyError(caught).message);
          return;
        }
        writer.current?.clear();
        writer.current?.idle();
        onAnchor(null);
        setText("");
        setQuery(lastAsked.current);
        setPhase("error");
        setError(friendlyError(caught));
      }
    },
    [
      editor,
      pageId,
      selection,
      target,
      stopStream,
      awareness,
      onAnchor,
      scheduleFlush,
      flush,
      resultOf,
    ],
  );

  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    // What has been written stays, still pending: it can be kept, retried or discarded.
    if (resultOf(textRef.current, true).trim()) {
      flush(true, false);
      setStopped("stop");
      setPhase("done");
    } else {
      stopStream();
      writer.current?.clear();
      writer.current?.idle();
      onAnchor(null);
      setText("");
      setQuery(lastAsked.current);
      setPhase("prompt");
      requestAnimationFrame(() => prompt.current?.focusEnd());
    }
  }, [stopStream, flush, onAnchor, resultOf]);

  // Started from a slash command or a shortcut that already knows what to do.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !initialRun) return;
    started.current = true;
    void run(initialRun);
  }, [initialRun, run]);

  // Esc stops while writing, wherever focus is (the prompt is disabled then).
  useEffect(() => {
    if (phase !== "running") return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [phase, stop]);

  // Focus follows the phase: the prompt when there is something to say next.
  useEffect(() => {
    if (phase === "done" || phase === "prompt" || phase === "error")
      requestAnimationFrame(() => prompt.current?.focus());
  }, [phase]);

  // Keep the newest words in view while they arrive, unless the person scrolled away.
  useEffect(() => {
    if (phase !== "running") return;
    const stopFollowing = () => {
      following.current = false;
    };
    window.addEventListener("wheel", stopFollowing, { passive: true });
    window.addEventListener("touchmove", stopFollowing, { passive: true });
    return () => {
      window.removeEventListener("wheel", stopFollowing);
      window.removeEventListener("touchmove", stopFollowing);
    };
  }, [phase]);

  useLayoutEffect(() => {
    if (!following.current || (phase !== "running" && phase !== "done")) return;
    // Once it is written, what to do with it (the menu under the prompt) comes into view too.
    const el =
      phase === "done"
        ? (root.current?.querySelector<HTMLElement>(".ai-writing-menu") ?? root.current)
        : end.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const limit = window.innerHeight - (phase === "done" ? 24 : 160);
    if (rect.bottom > limit) {
      const scroller = scrollParent(el);
      const delta = rect.bottom - limit;
      if (scroller) scroller.scrollTop += phase === "done" ? delta : Math.min(delta, 48);
    }
  }, [text, phase]);

  // On open: make sure the prompt is on screen without jumping the page about.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const room = window.innerHeight - 340;
    if (rect.top > room) {
      const scroller = scrollParent(el);
      if (scroller)
        scroller.scrollTo({
          top: scroller.scrollTop + rect.top - room,
          behavior: scrollBehavior(),
        });
    }
  }, []);

  // A click elsewhere while nothing has been asked yet just closes the prompt.
  useEffect(() => {
    if (phase !== "prompt" || query.trim()) return;
    const onDown = (event: PointerEvent) => {
      const el = root.current;
      if (!el || !(event.target instanceof Node) || el.contains(event.target)) return;
      if ((event.target as Element).closest?.('[role="menu"], [role="listbox"], [role="dialog"]'))
        return;
      onClose(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [phase, query, onClose]);

  // ---------------------------------------------------------------------------------------
  // Acting on the result

  const accept = useCallback(
    (placement: Placement) => {
      const view = liveView(editor);
      const live = writer.current;
      if (!view || !live || !live.hasWritten) return;
      const highlight = aiSessionOf(view.state)?.highlight ?? null;
      if (!live.keep(placement, highlight)) {
        setNotice("What AI wrote has been removed from the page.");
        return;
      }
      writer.current = null;
      onClose(false);
    },
    [editor, onClose],
  );

  const discard = useCallback(() => {
    stopStream();
    writer.current?.discard();
    writer.current = null;
    onClose(true);
  }, [stopStream, onClose]);

  const runCommand = (command: Command | undefined) => {
    if (!command) return;
    if (command.settle === "discard") return discard();
    if (command.settle) return accept(command.settle);
    if (command.retry) {
      const again = baseRun ?? lastRun;
      if (again) void run(again);
      return;
    }
    if (command.continues) {
      const previous = resultOf(textRef.current, false).trim();
      if (previous) void run({ action: "continue" }, { append: previous });
      return;
    }
    if (phase === "done" && command.run) {
      void run(asRefinement(command.run), { refine: true });
      return;
    }
    if (command.submenu) {
      setSubmenu(command.submenu);
      setQuery("");
      return;
    }
    if (command.lead) {
      setShape(command.lead.shape);
      setQuery(command.lead.text);
      requestAnimationFrame(() => prompt.current?.focusEnd());
      return;
    }
    if (command.special === "agent") {
      openAgent({ pageId, selection: selection?.text });
      onClose(true);
      return;
    }
    if (command.special === "image" || command.special === "aiBlock") {
      onSwitch(command.special);
      return;
    }
    if (command.run) {
      if (command.key === "ask" && command.run.instruction)
        rememberRecent(recentKind, command.run.instruction);
      void run(command.run);
    }
  };

  const submitPrompt = (value: string) => {
    const instruction = value.trim();
    if (phase === "done") return runCommand(commands[active] ?? commands[0]);
    if (!instruction) return;
    if (shape) {
      rememberRecent(recentKind, instruction);
      void run({ action: "draft", instruction, shape });
      return;
    }
    runCommand(commands[active] ?? commands[0]);
  };

  // The list under the prompt: the commands while asking, the next steps once written.
  const menuShown =
    (phase === "prompt" && commands.length > 0) ||
    (phase === "done" && commands.length > 0) ||
    (phase === "error" &&
      !!query.trim() &&
      error?.code !== "ai_over_budget" &&
      commands.length > 0);

  const onPromptKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (phase === "running") return;
    const list = menuShown ? commands : [];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!list.length) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => (index + step + list.length) % list.length);
      return;
    }
    if (event.key === "ArrowRight" && list[active]?.submenu && !query) {
      event.preventDefault();
      runCommand(list[active]);
      return;
    }
    if ((event.key === "ArrowLeft" || event.key === "Backspace") && !query && submenu !== "root") {
      event.preventDefault();
      setSubmenu("root");
      return;
    }
    if (event.key === "Backspace" && !query && submenu === "root" && phase !== "done") {
      // Backspace on an empty prompt hands the line back, unchanged.
      event.preventDefault();
      if (shape) setShape(undefined);
      else onClose(true);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      if (shape && phase !== "done") return;
      // Nothing to pick (an error with nothing typed): Enter does nothing rather than run a
      // command the person can't see.
      if (!list.length) {
        if (phase !== "done") event.preventDefault();
        return;
      }
      event.preventDefault();
      runCommand(list[active]);
    }
  };

  const onEscape = () => {
    if (submenu !== "root") {
      setSubmenu("root");
      setQuery("");
      return;
    }
    if (phase === "done" || phase === "error") return discard();
    if (shape) {
      setShape(undefined);
      setQuery("");
      return;
    }
    onClose(true);
  };

  // ---------------------------------------------------------------------------------------

  const display = resultOf(text, phase === "running");
  const working = phase === "running";
  const showResult = phase === "running" || phase === "done";
  const placeholder =
    submenu === "translate"
      ? "Search languages…"
      : submenu === "reformat"
        ? "Choose a format…"
        : submenu === "tone"
          ? "Choose a tone…"
          : phase === "done"
            ? "Tell AI what to change…"
            : selection
              ? "Ask AI to edit or write…"
              : "Ask AI to write anything…";

  return (
    <div
      ref={root}
      className="ai-writing"
      data-phase={phase}
      data-streaming={working || undefined}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {showResult && !display ? (
        <div className="ai-writing-result ai-rise" aria-live="polite" aria-busy={working}>
          <AiThinking label="Thinking" className="ai-writing-thinking" />
        </div>
      ) : null}
      <span ref={end} aria-hidden className="block h-0" />

      {phase === "error" && error ? (
        <div className="ai-writing-error ai-rise" role="alert">
          <AiMark size={15} tone="current" className="shrink-0 opacity-70" />
          <span className="min-w-0 flex-1 [text-wrap:pretty]">{error.message}</span>
          {error.code !== "ai_over_budget" && error.code !== "too_long" && lastRun ? (
            <button type="button" className="ai-writing-link" onClick={() => void run(lastRun)}>
              Try again
            </button>
          ) : null}
          <button type="button" className="ai-writing-link" onClick={discard}>
            Close
          </button>
        </div>
      ) : null}

      {phase === "done" && (notice || stopped) ? (
        <p className="ai-writing-status ai-rise" role={notice ? "alert" : "status"}>
          {notice ??
            (stopped === "length"
              ? "It stopped at the length limit. Keep what’s there, or ask for the rest."
              : "Stopped. What was written so far is still here to keep or discard.")}
        </p>
      ) : null}

      <div className="ai-writing-prompt">
        <AiPromptBox
          ref={prompt}
          value={working ? (lastRun ? runLabel(lastRun) : "") : query}
          onChange={(value) => {
            setQuery(value);
            if (shape && !value.startsWith(SHAPE_LABELS[shape].lead.trim())) setShape(undefined);
          }}
          onSubmit={submitPrompt}
          onStop={stop}
          onEscape={onEscape}
          onKeyDown={onPromptKey}
          working={working}
          autoFocus={!initialRun}
          placeholder={placeholder}
          leading={
            submenu !== "root" && (phase === "prompt" || phase === "done") ? (
              <button
                type="button"
                className="ai-writing-back"
                aria-label="Back"
                onClick={() => {
                  setSubmenu("root");
                  setQuery("");
                  prompt.current?.focus();
                }}
              >
                <ArrowLeft size={14} />
              </button>
            ) : (
              <AiMark size={16} working={working} />
            )
          }
          allowEmpty={phase === "done"}
          submitLabel={
            phase === "done" && !query.trim() ? (commands[active]?.label ?? "Done") : "Send"
          }
          aria-label={placeholder}
          aria-controls={menuShown ? menuId : undefined}
          aria-activedescendant={menuShown ? `${menuId}-${active}` : undefined}
        />
        {menuShown ? (
          <CommandList
            id={menuId}
            commands={commands}
            active={active}
            onHover={setActive}
            onPick={runCommand}
            title={
              submenu === "tone"
                ? "Change tone"
                : submenu === "translate"
                  ? "Translate to"
                  : submenu === "reformat"
                    ? "Reformat"
                    : null
            }
          />
        ) : null}
      </div>

      {working ? (
        <span className="sr-only" aria-live="polite">
          Writing. Press Escape to stop.
        </span>
      ) : null}
    </div>
  );
}

function CommandList({
  id,
  commands,
  active,
  onHover,
  onPick,
  title,
}: {
  id: string;
  commands: Command[];
  active: number;
  onHover: (index: number) => void;
  onPick: (command: Command) => void;
  title: string | null;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [above, setAbove] = useState(false);

  useEffect(() => {
    // Measured once the host is in the page and settled: below unless there is truly no room.
    const id = requestAnimationFrame(() => {
      const menu = list.current?.parentElement;
      const anchor = menu?.parentElement;
      if (!menu || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      if (!rect.height) return;
      const below = window.innerHeight - rect.bottom;
      setAbove(below < 240 && rect.top > below + 120);
    });
    return () => cancelAnimationFrame(id);
  }, []);

  useLayoutEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Pointer movement (not a list scrolling under a resting pointer) moves the highlight.
  const pointer = useRef<{ x: number; y: number } | null>(null);

  let lastGroup = "";
  return (
    <div
      className={cn(
        "ai-writing-menu easel-suggestion-menu easel-popper",
        above ? "ai-writing-menu--above" : null,
      )}
      data-side={above ? "top" : "bottom"}
    >
      <div
        ref={list}
        className="easel-scroll ai-writing-menu-scroll"
        id={id}
        role="listbox"
        aria-label={title ?? "AI commands"}
      >
        {title ? <div className="ai-writing-menu-group">{title}</div> : null}
        {commands.map((command, index) => {
          const header = !title && command.group && command.group !== lastGroup;
          lastGroup = command.group;
          return (
            <div key={command.key}>
              {command.separated ? <div className="ai-writing-menu-rule" aria-hidden /> : null}
              {header ? <div className="ai-writing-menu-group">{command.group}</div> : null}
              <button
                type="button"
                role="option"
                id={`${id}-${index}`}
                data-index={index}
                aria-selected={index === active}
                className={cn("ai-writing-menu-item", index === active && "bg-[var(--bg-hover)]")}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={(event) => {
                  const last = pointer.current;
                  pointer.current = { x: event.clientX, y: event.clientY };
                  if (last && last.x === event.clientX && last.y === event.clientY) return;
                  if (index !== active) onHover(index);
                }}
                onClick={() => onPick(command)}
              >
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center",
                    command.key === "ask"
                      ? "text-[var(--ai)]"
                      : command.settle && command.settle !== "discard" && index === 0
                        ? "text-[var(--ai-text)]"
                        : "text-[var(--text-secondary)]",
                  )}
                >
                  {command.icon}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {command.key === "ask" ? (
                    <>
                      <span className="text-[var(--text-secondary)]">Ask AI: </span>
                      {command.label}
                    </>
                  ) : (
                    command.label
                  )}
                </span>
                {command.submenu ? (
                  <ChevronRight size={14} className="shrink-0 text-[var(--text-tertiary)]" />
                ) : index === active && (command.key === "ask" || command.settle) ? (
                  <span className="easel-kbd shrink-0">↵</span>
                ) : null}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node) {
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

/** Puts the caret back where it was before the prompt opened. */
export function restoreSelection(editor: any, target: AiTarget) {
  const view = liveView(editor);
  if (!view) return;
  try {
    if (target.kind === "selection") {
      const highlight = aiSessionOf(view.state)?.highlight;
      const from = highlight?.from ?? target.from;
      const to = highlight?.to ?? target.to;
      const size = view.state.doc.content.size;
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, Math.min(from, size), Math.min(to, size)),
        ),
      );
      view.focus();
    } else {
      editor.setTextCursorPosition(target.blockId, "end");
      editor.focus();
    }
  } catch {
    editor.focus?.();
  }
}
