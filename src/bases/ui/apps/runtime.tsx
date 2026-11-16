"use client";

import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { AppWindow, ArrowLeft, Eye, X } from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PublicApp, PublicPage } from "../../apps";
import { PageGrid, PageScope, type Runtime, RuntimeProvider, createApi } from "./elements";

/** Where the visitor is: a page, perhaps for one record, perhaps with a record open beside it. */
type Place = { pageId: string | null; recordId: number | null; panel: Panel | null };
type Panel = { pageId: string; recordId: number };

const toId = (raw: string | null) => (raw && /^\d{1,15}$/.test(raw) ? Number(raw) : null);

function readPlace(basePath: string, pages: PublicPage[]): Place {
  const rest = window.location.pathname.slice(basePath.length).split("/").filter(Boolean);
  const query = new URLSearchParams(window.location.search);
  const page = pages.find((p) => p.id === rest[0]);
  const panelPage = pages.find((p) => p.id === query.get("open") && p.record);
  const record = toId(query.get("r"));
  return {
    pageId: page?.id ?? null,
    recordId: page?.record ? record : null,
    panel: panelPage && record ? { pageId: panelPage.id, recordId: record } : null,
  };
}

function placeUrl(basePath: string, place: Place, keep: string): string {
  const query = new URLSearchParams(keep);
  query.delete("r");
  query.delete("open");
  if (place.panel) {
    query.set("open", place.panel.pageId);
    query.set("r", String(place.panel.recordId));
  } else if (place.recordId) query.set("r", String(place.recordId));
  const text = query.toString();
  return `${basePath}${place.pageId ? `/${place.pageId}` : ""}${text ? `?${text}` : ""}`;
}

/** Cloudflare Turnstile for writes from people who are not signed in; one token per write. */
function useTurnstile(siteKey: string | null) {
  const token = useRef<string | null>(null);
  const widget = useRef<string | null>(null);
  useEffect(() => {
    if (!siteKey) return;
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => {
      widget.current = (window as any).turnstile?.render("#easel-app-turnstile", {
        sitekey: siteKey,
        callback: (t: string) => {
          token.current = t;
        },
      });
    };
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [siteKey]);
  return useCallback(() => {
    const t = token.current;
    token.current = null;
    // A token works once; ask for the next one straight away.
    if (t && widget.current) (window as any).turnstile?.reset(widget.current);
    return t;
  }, []);
}

export function AppIcon({ icon, size = 24 }: { icon: string | null; size?: number }) {
  return icon ? (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center leading-none"
      style={{ width: size, height: size, fontSize: size * 0.8 }}
    >
      {icon}
    </span>
  ) : (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-[5px] bg-[var(--accent-fill)] text-white"
      style={{ width: size, height: size }}
    >
      <AppWindow size={Math.round(size * 0.62)} />
    </span>
  );
}

/**
 * A published app: its own bar with the app's name and pages, the page underneath, and a
 * panel for the record a list opens. Nothing here knows about the workspace around the base.
 */
export function AppRuntime({
  app,
  endpoint,
  basePath,
  initial,
  signInHref,
}: {
  app: PublicApp;
  /** Where element requests go: `/api/apps/<token>` or the builder's preview of a draft. */
  endpoint: string;
  /** The app's own address, e.g. `/a/<token>`. */
  basePath: string;
  initial: { pageId: string | null; recordId: number | null; panel: Panel | null };
  signInHref: string;
}) {
  const navPages = useMemo(() => app.pages.filter((p) => p.nav), [app.pages]);
  const home = navPages[0] ?? app.pages.find((p) => !p.record) ?? app.pages[0] ?? null;
  const [place, setPlace] = useState<Place>(initial);
  const [version, setVersion] = useState(0);
  const takeToken = useTurnstile(app.turnstileSiteKey);
  const api = useMemo(() => createApi(endpoint, takeToken), [endpoint, takeToken]);

  const go = useCallback(
    (next: Place, replace = false) => {
      setPlace(next);
      const url = placeUrl(basePath, next, window.location.search);
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    },
    [basePath],
  );
  useEffect(() => {
    const onPop = () => setPlace(readPlace(basePath, app.pages));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [basePath, app.pages]);

  const page = app.pages.find((p) => p.id === place.pageId) ?? home;
  const panelPage = place.panel ? app.pages.find((p) => p.id === place.panel!.pageId) : null;
  const runtime = useMemo<Runtime>(
    () => ({
      api,
      app,
      version,
      refresh: () => setVersion((v) => v + 1),
      building: false,
      goToPage: (pageId) => {
        go({ pageId, recordId: null, panel: null });
        window.scrollTo({ top: 0 });
      },
      openRecord: (pageId, recordId, how) => {
        if (how === "panel") go({ ...place, panel: { pageId, recordId } });
        else {
          go({ pageId, recordId, panel: null });
          window.scrollTo({ top: 0 });
        }
      },
      closeRecord: () => {
        if (place.panel) go({ ...place, panel: null }, true);
        else go({ pageId: home?.id ?? null, recordId: null, panel: null }, true);
      },
    }),
    [api, app, version, go, place, home],
  );

  return (
    <RuntimeProvider value={runtime}>
      <div className="flex min-h-dvh flex-col bg-[var(--bg-primary)]">
        {app.preview ? (
          <div className="flex min-h-9 items-center justify-center gap-2 bg-[var(--accent-bg)] px-4 py-1.5 text-center text-[13px] text-[var(--accent-text)]">
            <Eye size={14} aria-hidden className="shrink-0" />
            <span>Preview of the draft. Visitors see the app as it was last published.</span>
          </div>
        ) : null}
        <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg-primary)]">
          <div className="mx-auto flex h-12 w-full max-w-[1200px] items-center gap-3 px-4 md:px-8">
            <button
              type="button"
              onClick={() => home && runtime.goToPage(home.id)}
              className="easel-hover -ml-1.5 flex h-8 min-w-0 shrink items-center gap-2 rounded-[6px] px-1.5 hover:bg-[var(--bg-hover)]"
            >
              <AppIcon icon={app.icon} size={22} />
              <span className="min-w-0 truncate text-[15px] font-semibold">{app.name}</span>
            </button>
            {navPages.length > 1 ? (
              <PageNav
                pages={navPages}
                current={page?.record ? null : (page?.id ?? null)}
                onGo={runtime.goToPage}
                className="ml-2 hidden min-w-0 flex-1 md:flex"
              />
            ) : null}
            <div className="ml-auto flex shrink-0 items-center gap-2 text-[13px] text-[var(--text-secondary)]">
              {app.viewer.signedIn ? (
                app.viewer.name ? (
                  <span className="hidden max-w-[160px] truncate sm:block">{app.viewer.name}</span>
                ) : null
              ) : (
                <Button asChild size="sm" variant="outline">
                  <a href={signInHref}>Sign in</a>
                </Button>
              )}
            </div>
          </div>
          {navPages.length > 1 ? (
            <PageNav
              pages={navPages}
              current={page?.record ? null : (page?.id ?? null)}
              onGo={runtime.goToPage}
              className="flex border-t border-[var(--border)] px-2 md:hidden"
            />
          ) : null}
        </header>
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-5 md:px-8 md:py-7">
          {page ? (
            <PageScope
              key={`${page.id}:${place.recordId ?? ""}`}
              page={page}
              recordId={place.recordId}
            >
              {page.record ? (
                <button
                  type="button"
                  onClick={() =>
                    window.history.length > 1
                      ? window.history.back()
                      : home && runtime.goToPage(home.id)
                  }
                  className="easel-hover -ml-1.5 mb-3 flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <ArrowLeft size={14} aria-hidden /> Back
                </button>
              ) : (
                <h1 className="mb-4 text-[24px] font-bold leading-[30px] [overflow-wrap:anywhere] [text-wrap:balance]">
                  {page.name}
                </h1>
              )}
              <div className="easel-fade">
                <PageGrid page={page} />
              </div>
            </PageScope>
          ) : (
            <EmptyState title="This app has no pages yet" />
          )}
        </main>
        <footer className="px-4 pb-6 pt-2 text-center text-[12px] text-[var(--text-tertiary)]">
          {app.turnstileSiteKey ? (
            <div id="easel-app-turnstile" className="mb-3 flex justify-center" />
          ) : null}
          {app.workspaceName ? `An app from ${app.workspaceName} · ` : ""}Made with Easel
        </footer>
      </div>
      <DialogPrimitive.Root
        open={!!panelPage}
        onOpenChange={(open) => {
          if (!open) go({ ...place, panel: null });
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-40 bg-[var(--bg-overlay)]" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="easel-peek fixed inset-y-0 right-0 z-50 flex w-full max-w-[560px] flex-col bg-[var(--bg-primary)] shadow-[var(--shadow-popover)] outline-none"
          >
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3">
              <DialogPrimitive.Title className="min-w-0 flex-1 truncate px-1 text-[14px] font-medium text-[var(--text-secondary)]">
                {panelPage?.name}
              </DialogPrimitive.Title>
              <DialogPrimitive.Close asChild>
                <Button size="icon" variant="subtle" aria-label="Close">
                  <X size={16} aria-hidden />
                </Button>
              </DialogPrimitive.Close>
            </div>
            <div className="easel-scroll min-h-0 flex-1 overflow-y-auto p-4">
              {panelPage && place.panel ? (
                <PageScope
                  key={`${panelPage.id}:${place.panel.recordId}`}
                  page={panelPage}
                  recordId={place.panel.recordId}
                >
                  <PageGrid page={panelPage} stacked />
                </PageScope>
              ) : null}
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </RuntimeProvider>
  );
}

function PageNav({
  pages,
  current,
  onGo,
  className,
}: {
  pages: PublicPage[];
  current: string | null;
  onGo: (pageId: string) => void;
  className?: string;
}) {
  return (
    <nav
      aria-label="Pages"
      className={cn("items-stretch gap-0.5 overflow-x-auto [scrollbar-width:none]", className)}
    >
      {pages.map((p) => (
        <button
          key={p.id}
          type="button"
          aria-current={current === p.id ? "page" : undefined}
          onClick={() => onGo(p.id)}
          className={cn(
            "easel-hover relative flex h-11 shrink-0 items-center px-2.5 text-[14px] md:h-12",
            current === p.id
              ? "font-medium text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
          )}
        >
          {p.name}
          {current === p.id ? (
            <span
              aria-hidden
              className="absolute inset-x-2.5 bottom-0 h-[2px] rounded-full bg-[var(--text-primary)]"
            />
          ) : null}
        </button>
      ))}
    </nav>
  );
}
