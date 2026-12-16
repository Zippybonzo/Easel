"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useLatch } from "../use-latch";

const EVENT = "easel:status-dialog";

/** Opens the status dialog from anywhere (the account menu, a profile card, settings). */
export function openStatusDialog(): void {
  window.dispatchEvent(new Event(EVENT));
}

// The dialog (with its emoji picker) loads the first time it opens, not with the app shell.
const StatusDialog = dynamic(() => import("./status-dialog").then((m) => m.StatusDialog), {
  ssr: false,
});

/** Mounted once in the app shell; listens for `openStatusDialog`. */
export function StatusDialogHost() {
  const [open, setOpen] = useState(false);
  const mounted = useLatch(open);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return mounted ? <StatusDialog open={open} onOpenChange={setOpen} /> : null;
}
