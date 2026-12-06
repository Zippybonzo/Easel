"use client";

import { type RefObject, useEffect } from "react";

const THROTTLE_MS = 2500;

/** Whether a key press is someone trying to write (a letter, digit or symbol), not a shortcut. */
export function isTypingKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">) {
  return (
    event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey
  );
}

/**
 * Typing into a locked page does nothing, which can look like a bug. After someone clicks into the
 * page body (or its read-only title) and types, the "Locked" label pulses once to say why.
 * Quiet by design: one short pulse, at most every couple of seconds, none with reduced motion.
 */
export function useLockedNudge(
  locked: boolean,
  article: RefObject<HTMLElement | null>,
  label: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!locked) return;
    let inside = false;
    let last = 0;
    const onPointer = (event: PointerEvent) => {
      inside = !!article.current?.contains(event.target as Node);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !isTypingKey(event)) return;
      const target = event.target as HTMLElement | null;
      const inField = target?.closest?.("textarea, input");
      const ownReadOnly =
        inField instanceof HTMLTextAreaElement &&
        inField.readOnly &&
        article.current?.contains(inField);
      const onBody = target === document.body && inside;
      if (!ownReadOnly && !onBody) return;
      const now = Date.now();
      if (now - last < THROTTLE_MS) return;
      last = now;
      const el = label.current;
      if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      el.animate(
        [
          { backgroundColor: "transparent" },
          { backgroundColor: "var(--bg-active)" },
          { backgroundColor: "transparent" },
        ],
        { duration: 700, easing: "ease-in-out" },
      );
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [locked, article, label]);
}
