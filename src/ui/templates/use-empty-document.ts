"use client";

import { type RefObject, useEffect, useState } from "react";

export const DOCUMENT_EMPTY_EVENT = "easel:document-empty";

function hasContent(root: HTMLElement): boolean {
  const blocks = root.querySelectorAll<HTMLElement>("[data-content-type]");
  for (const block of blocks) {
    if (block.dataset.contentType !== "paragraph") return true;
    if ((block.textContent ?? "").trim() !== "") return true;
  }
  return false;
}

export function useEmptyDocument(
  pageId: string,
  initialEmpty: boolean,
  active: boolean,
  wrapper: RefObject<HTMLElement | null>,
): boolean {
  const [empty, setEmpty] = useState(initialEmpty);

  useEffect(() => setEmpty(initialEmpty), [pageId, initialEmpty]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent(DOCUMENT_EMPTY_EVENT, { detail: { pageId, empty } }));
  }, [pageId, empty]);

  useEffect(() => {
    const root = wrapper.current;
    if (!active || !empty) return;
    const dismiss = () => setEmpty(false);
    window.addEventListener("easel:focus-editor-start", dismiss);
    root?.addEventListener("focusin", dismiss);
    return () => {
      window.removeEventListener("easel:focus-editor-start", dismiss);
      root?.removeEventListener("focusin", dismiss);
    };
  }, [active, empty, wrapper]);

  useEffect(() => {
    const root = wrapper.current;
    if (!active || !empty || !root) return;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (hasContent(root)) setEmpty(false);
      });
    };
    const observer = new MutationObserver(check);
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    check();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [active, empty, pageId, wrapper]);

  return active && empty;
}
