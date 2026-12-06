"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Open on hover, like a comment: a short wait before opening (so passing over doesn't flash
 * it), and a grace period on leaving, long enough to move onto it. A click still opens it, for
 * touch screens and for keeping it put.
 */
export function useHoverOpen(openDelay = 160, closeDelay = 220) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Clicked or pressed inside: it stays until a click elsewhere closes it.
  const pinned = useRef(false);
  const justPinned = useRef(false);
  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => clear, [clear]);
  const enter = useCallback(
    (event: { pointerType?: string }) => {
      if (event.pointerType === "touch") return;
      clear();
      timer.current = setTimeout(() => setOpen(true), openDelay);
    },
    [clear, openDelay],
  );
  const leave = useCallback(() => {
    clear();
    if (pinned.current) return;
    timer.current = setTimeout(() => setOpen(false), closeDelay);
  }, [clear, closeDelay]);
  const stay = useCallback(() => clear(), [clear]);
  const pin = useCallback(() => {
    clear();
    pinned.current = true;
  }, [clear]);
  return {
    open,
    setOpen: (next: boolean) => {
      clear();
      // The trigger's own click toggles: when hovering already opened it, that click pins it
      // open instead of closing it again.
      if (!next && justPinned.current) return;
      if (!next) pinned.current = false;
      setOpen(next);
    },
    trigger: {
      onPointerEnter: enter,
      onPointerLeave: leave,
      onClickCapture: () => {
        pin();
        justPinned.current = true;
        setTimeout(() => {
          justPinned.current = false;
        }, 0);
        setOpen(true);
      },
    },
    content: { onPointerEnter: stay, onPointerLeave: leave, onPointerDownCapture: pin },
  };
}
