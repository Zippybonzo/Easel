"use client";

import { startsSoftNavigation } from "@/lib/nav-click";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { peekNavigation, subscribeNavigation } from "./nav-intent";

/** Navigations that settle faster than this never show the bar, so cached routes stay clean. */
const SHOW_AFTER_MS = 140;
/** A route that never arrives should not leave the bar crawling forever. */
const GIVE_UP_MS = 12_000;
/** The "done" state's run to the end and fade (--dur-pop-in, then --dur-fade), with slack. */
const FINISH_MS = 300;

/**
 * A thin bar along the top edge that crawls while a route change is in flight and completes
 * when the new route's pathname arrives. Driven by link clicks and by `announceNavigation`, and
 * styled in src/ui/styles/sidebar.css (`.easel-nav-progress`); the global reduced-motion rule
 * flattens its easing.
 */
export function NavProgress() {
  const pathname = usePathname();
  const ref = useRef<HTMLDivElement | null>(null);
  const timers = useRef<{ show?: number; giveUp?: number; reset?: number }>({});
  const active = useRef(false);

  const api = useRef({
    start() {
      const el = ref.current;
      if (!el || active.current) return;
      active.current = true;
      window.clearTimeout(timers.current.reset);
      timers.current.show = window.setTimeout(() => {
        if (!active.current) return;
        el.dataset.state = "idle";
        void el.getBoundingClientRect();
        el.dataset.state = "loading";
      }, SHOW_AFTER_MS);
      timers.current.giveUp = window.setTimeout(() => api.current.finish(), GIVE_UP_MS);
    },
    finish() {
      const el = ref.current;
      if (!active.current) return;
      active.current = false;
      window.clearTimeout(timers.current.show);
      window.clearTimeout(timers.current.giveUp);
      if (!el || el.dataset.state !== "loading") return;
      el.dataset.state = "done";
      timers.current.reset = window.setTimeout(() => {
        el.dataset.state = "idle";
      }, FINISH_MS);
    },
  });

  useEffect(() => {
    const { start } = api.current;
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as
        | HTMLAnchorElement
        | null
        | undefined;
      if (!anchor) return;
      const link = {
        href: anchor.href,
        target: anchor.target,
        download: anchor.hasAttribute("download"),
      };
      if (startsSoftNavigation(event, link, new URL(window.location.href))) start();
    };
    // After React's own handlers, so `defaultPrevented` reflects the router taking the click.
    document.addEventListener("click", onClick);
    const offIntent = subscribeNavigation(() => {
      const intent = peekNavigation();
      // A page being made is already on screen and taking keys: nothing to wait for.
      if (intent && !intent.fresh && window.location.pathname !== `/${intent.id}`) start();
    });
    return () => {
      document.removeEventListener("click", onClick);
      offIntent();
    };
  }, []);

  useEffect(() => {
    if (pathname) api.current.finish();
  }, [pathname]);

  useEffect(
    () => () => {
      window.clearTimeout(timers.current.show);
      window.clearTimeout(timers.current.giveUp);
      window.clearTimeout(timers.current.reset);
    },
    [],
  );

  return <div ref={ref} className="easel-nav-progress" data-state="idle" aria-hidden />;
}
