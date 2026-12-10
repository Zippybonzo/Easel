"use client";

import { desktop } from "@/lib/desktop";
import { workspacePath } from "@/lib/paths";
import type { useRouter } from "next/navigation";

type Router = ReturnType<typeof useRouter>;

/** Quick switches never show the bar or the dimming; see `html[data-workspace-switch]`. */
const SHOW_AFTER_MS = 140;
/** WorkspaceGuard reloads by 3s if the soft switch stalls; this only tidies up after that. */
const GIVE_UP_MS = 10_000;

let switching: { slug: string; timers: number[]; bar: HTMLDivElement | null } | null = null;

/**
 * Opens another of your workspaces without reloading the app.
 *
 * The router goes to the workspace, then WorkspaceGuard sees the shell still belongs to the
 * old one and refreshes the whole tree once, so the workspace's sidebar, settings and data
 * arrive together. Scripts, styles, fonts and the editor stay loaded, which is most of what a
 * full reload cost. In the meantime the page dims and a progress line runs along the top, so
 * nobody is left looking at the old sidebar beside the new workspace's home.
 *
 * In Easel Desktop's sidebar view, the tab on screen does the switching (the sidebar follows
 * whichever workspace that tab is in).
 */
export function switchWorkspace(router: Router, slug: string, sub?: string): void {
  const path = workspacePath(slug, sub);
  const bridge = desktop();
  if (bridge?.role === "sidebar") {
    bridge.dispatch({ type: "navigate", path });
    return;
  }
  begin(slug);
  router.push(path);
}

/** The shell for this workspace is on screen: a switch to it has landed. */
export function workspaceShown(slug: string): void {
  if (switching?.slug === slug) end();
}

/** Lets the router learn the workspace's route ahead of a click (a hover on its row). */
export function prefetchWorkspace(router: Router, slug: string): void {
  if (desktop()?.role === "sidebar") return;
  router.prefetch(workspacePath(slug));
}

function begin(slug: string) {
  end();
  const root = document.documentElement;
  const state: NonNullable<typeof switching> = { slug, timers: [], bar: null };
  switching = state;
  state.timers.push(
    window.setTimeout(() => {
      if (switching !== state) return;
      root.dataset.workspaceSwitch = "";
      // Outside React: the shell it would live in is the thing being replaced.
      const bar = document.createElement("div");
      bar.className = "easel-nav-progress";
      bar.dataset.state = "idle";
      bar.setAttribute("aria-hidden", "true");
      document.body.appendChild(bar);
      void bar.getBoundingClientRect();
      bar.dataset.state = "loading";
      state.bar = bar;
    }, SHOW_AFTER_MS),
    window.setTimeout(() => {
      if (switching === state) end();
    }, GIVE_UP_MS),
  );
}

function end() {
  const state = switching;
  if (!state) return;
  switching = null;
  for (const timer of state.timers) window.clearTimeout(timer);
  delete document.documentElement.dataset.workspaceSwitch;
  const bar = state.bar;
  if (!bar) return;
  bar.dataset.state = "done";
  window.setTimeout(() => bar.remove(), 400);
}
