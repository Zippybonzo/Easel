"use client";

import { LAST_WORKSPACE_COOKIE } from "@/lib/last-workspace";
import { useEffect } from "react";

// Apart from the sign-in page's LoginIdentity (./last-workspace), so the workspace layout that
// mounts this does not also load the sign-in page's shell.
export const LAST_WORKSPACE_KEY = "easel:last-workspace";

/** Records the workspace the user is in so the sign-in page can welcome them back to it. */
export function RememberWorkspace({ name }: { name: string }) {
  useEffect(() => {
    try {
      localStorage.setItem(LAST_WORKSPACE_KEY, JSON.stringify({ name }));
      // The cookie lets the server render the welcome-back heading; localStorage stays as the
      // fallback for sign-ins from before it existed.
      document.cookie = `${LAST_WORKSPACE_COOKIE}=${encodeURIComponent(name.slice(0, 100))}; path=/; max-age=31536000; samesite=lax`;
    } catch {}
  }, [name]);
  return null;
}
