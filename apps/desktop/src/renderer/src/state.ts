import { useEffect, useState } from "react";
import type { ChromeState } from "../../shared/ipc";

/** The main process's state, as it pushes it. */
export function useChromeState(): ChromeState | null {
  const [state, setState] = useState<ChromeState | null>(null);
  useEffect(() => {
    let live = true;
    const off = window.easelChrome.onState((next) => setState(next));
    void window.easelChrome.getState().then((initial) => {
      if (live) setState((current) => current ?? initial);
    });
    return () => {
      live = false;
      off();
    };
  }, []);
  return state;
}

export const api = () => window.easelChrome;

export const isMac = (state: ChromeState) => state.platform === "darwin";

/** ⌘ on macOS, Ctrl elsewhere, for tooltips. */
export const mod = (state: ChromeState, key: string) => (isMac(state) ? `⌘${key}` : `Ctrl+${key}`);
