"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (widgetId?: string) => void;
  remove?: (widgetId?: string) => void;
};

const globalTurnstile = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile;

/** Loads the Turnstile script once per page; later widgets reuse the same global. */
let scriptPromise: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  const ready = globalTurnstile();
  if (ready) return Promise.resolve(ready);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => {
      const api = globalTurnstile();
      if (api) resolve(api);
      else reject(new Error("Turnstile did not load"));
    };
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error("Turnstile did not load"));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export type TurnstileHandle = {
  /** Spends nothing new: asks Turnstile for a fresh challenge and clears the held token. */
  reset: () => void;
};

/**
 * A Turnstile challenge bound to its own mount. Tokens are single use, so the parent calls
 * `reset()` after every failed submit. Expiry and errors clear the token. Unmounting removes
 * the widget and clears the token, so a remount (e.g. "Submit another response") starts fresh.
 */
export const TurnstileWidget = forwardRef<
  TurnstileHandle,
  {
    siteKey: string;
    onToken: (token: string | null) => void;
    id?: string;
    className?: string;
  }
>(function TurnstileWidget({ siteKey, onToken, id, className }, ref) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useImperativeHandle(
    ref,
    () => ({
      reset: () => {
        onTokenRef.current(null);
        const api = globalTurnstile();
        if (api && widgetRef.current !== null) api.reset(widgetRef.current);
      },
    }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const host = hostRef.current;
    loadTurnstile()
      .then((api) => {
        if (cancelled || !host) return;
        widgetRef.current = api.render(host, {
          sitekey: siteKey,
          callback: (token: string) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(null),
          "error-callback": () => onTokenRef.current(null),
        });
      })
      .catch(() => {
        if (!cancelled) onTokenRef.current(null);
      });
    return () => {
      cancelled = true;
      onTokenRef.current(null);
      const widget = widgetRef.current;
      widgetRef.current = null;
      if (widget !== null) globalTurnstile()?.remove?.(widget);
    };
  }, [siteKey]);

  return <div ref={hostRef} id={id} className={className} />;
});
