"use client";

import { apiGet, apiPatch } from "@/lib/fetcher";
import { plainToInline } from "@/lib/rich-text";
import { useIsMobile } from "@/lib/use-media-query";
import { Button } from "@/ui/button";
import { PageDiscussion } from "@/ui/comments/page-discussion";
import { Dialog, DialogContent } from "@/ui/dialog";
import { ChevronDown, ChevronUp, LayoutTemplate, Maximize2, X } from "@/ui/icons";
import { MailEmailSlot } from "@/ui/mail/email-slot";
import { useMailDatabaseId } from "@/ui/mail/unread";
import { PageIcon } from "@/ui/page-icon";
import { PageBodySkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QuickAddField, type QuickAddHandle } from "../quick-add/field";
import { normalizeRowLayout } from "../row-layout";
import type { DatabaseStore } from "../store";
import type { RowDTO } from "../types";
import { DatabaseContext, type DatabaseContextValue, useDatabase } from "./context";
import { PropertiesStrip } from "./properties-strip";
import { RowLayoutDialog } from "./row-layout-dialog";
import { RowLayoutView } from "./row-layout-view";

const ReadOnlyEditor = dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <PageBodySkeleton />,
});
const PageEditor = dynamic(() => import("@/editor/editor").then((m) => m.PageEditor), {
  ssr: false,
  loading: () => <PageBodySkeleton />,
});

export function RowPeek({
  store,
  pageId,
  mode,
  closing = false,
  onClose,
  onNavigate,
  currentUser,
}: {
  store: DatabaseStore;
  pageId: string;
  mode: "side" | "center";
  /** The parent keeps the peek mounted briefly so its exit animation can play. */
  closing?: boolean;
  onClose: () => void;
  onNavigate: (pageId: string) => void;
  currentUser: { id: string; name: string; color: string; avatarUrl: string | null };
}) {
  const router = useRouter();
  const isMobile = useIsMobile();
  const { rows } = store;
  const databaseContext = useDatabase();
  // An email's page is the email: no body to type into (its comments are for notes).
  const mailDatabaseId = useMailDatabaseId();
  const isMail = !!mailDatabaseId && mailDatabaseId === store.database?.pageId;
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const asideRef = useRef<HTMLElement | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  // What had focus as the peek opened, read while rendering, before anything inside takes it.
  const opener = useRef(typeof window === "undefined" ? null : window.document.activeElement);
  const index = rows.findIndex((r) => r.id === pageId);
  const [fetched, setFetched] = useState<RowDTO | null>(null);
  const fetchedRef = useRef(fetched);
  const quickTitle = useRef<QuickAddHandle>(null);
  fetchedRef.current = fetched;
  const [document, setDocument] = useState<any[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [detached, setDetached] = useState<{ title: string; icon: any } | null>(null);

  useEffect(() => {
    let live = true;
    setDocument(null);
    apiGet<{ blocks: any[]; canEdit: boolean }>(`/api/pages/${pageId}/document`)
      .then((r) => {
        if (!live) return;
        setDocument(r.blocks);
        setCanEdit(r.canEdit);
      })
      .catch(() => {
        if (live) setDocument([]);
      });
    return () => {
      live = false;
    };
  }, [pageId]);

  useEffect(() => {
    setFetched(null);
    setDetached(null);
    if (index >= 0) return;
    let live = true;
    apiGet<{ row: RowDTO | null }>(`/api/rows/${pageId}`)
      .then((r) => {
        if (!live) return;
        if (r.row) setFetched(r.row);
        else setDetached({ title: "Untitled", icon: null });
      })
      .catch(() => {
        if (live) setDetached({ title: "Untitled", icon: null });
      });
    return () => {
      live = false;
    };
  }, [pageId, index >= 0]);

  const fetchedContext = useMemo<DatabaseContextValue>(
    () => ({
      ...databaseContext,
      updateValue: async (id, propertyId, value) => {
        const current = fetchedRef.current;
        const previous = current?.id === id ? current.values[propertyId] : undefined;
        setFetched((prev) =>
          prev?.id === id ? { ...prev, values: { ...prev.values, [propertyId]: value } } : prev,
        );
        try {
          await apiPatch(`/api/rows/${id}/values`, { values: { [propertyId]: value } });
        } catch (e) {
          setFetched((prev) =>
            prev?.id === id && prev.values[propertyId] === value
              ? { ...prev, values: { ...prev.values, [propertyId]: previous } }
              : prev,
          );
          toastRef.current((e as Error).message || "That change could not be saved", {
            tone: "error",
          });
        }
      },
    }),
    [databaseContext],
  );

  const [layoutOpen, setLayoutOpen] = useState(false);
  const layout = useMemo(
    () => normalizeRowLayout(store.database?.rowLayout, store.database?.properties ?? []),
    [store.database?.rowLayout, store.database?.properties],
  );

  const loadedRow = rows[index];
  const row = loadedRow ?? fetched ?? undefined;
  const title = row?.title ?? detached?.title ?? "";
  const icon = row?.icon ?? detached?.icon ?? null;
  const isTemplate = !loadedRow && !!fetched?.isTemplate;

  // The side peek is not a dialog, but it is where the person just went: focus moves into it
  // (it is portalled to the end of the page, far from the row in tab order) and goes back to
  // the table, or whatever opened it, when it closes. Centre and phone peeks are dialogs,
  // which do the same themselves.
  useEffect(() => {
    const aside = asideRef.current;
    const active = opener.current;
    // Where focus goes back to: what opened the peek, or, when that was a menu that is gone
    // by now, the table (or card) the row is shown in.
    const usable =
      active instanceof HTMLElement &&
      active !== window.document.body &&
      !aside?.contains(active) &&
      !active.closest("[data-radix-popper-content-wrapper], [role=menu], [role=dialog]");
    const shown = window.document.querySelector<HTMLElement>(
      `[data-row-id="${CSS.escape(pageId)}"], [data-marquee-id="${CSS.escape(pageId)}"]`,
    );
    const from = usable ? active : shown;
    returnTo.current = from ? (from.closest<HTMLElement>("[role=grid]") ?? from) : null;
    if (mode !== "side" || isMobile) return;
    // The panel itself, not its Close button, whose tooltip would take the first Escape,
    // unless an untitled row's title has already taken focus.
    if (!aside?.contains(window.document.activeElement)) aside?.focus({ preventScroll: true });
  }, [mode, isMobile]);

  useEffect(() => {
    if (!closing) return;
    const back = returnTo.current;
    const active = window.document.activeElement;
    const stranded =
      !active || active === window.document.body || !!asideRef.current?.contains(active);
    if (back?.isConnected && stranded) back.focus({ preventScroll: true });
  }, [closing]);

  useEffect(() => {
    if (mode !== "side" || isMobile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      onClose();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || asideRef.current?.contains(target)) return;
      if (
        target.closest(
          "[data-radix-popper-content-wrapper], [data-radix-portal], [role='dialog'], [role='menu'], [role='listbox'], [data-sonner-toast]",
        )
      )
        return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [mode, isMobile, onClose]);

  const body = (
    <div className="flex h-full flex-col">
      <div className="flex h-[var(--topbar-height)] shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 sm:px-3">
        <Tooltip label="Close" shortcut={mode === "side" && !isMobile ? "Escape" : undefined}>
          <Button size="icon" variant="subtle" onClick={onClose} aria-label="Close">
            <X size={16} />
          </Button>
        </Tooltip>
        {index >= 0 && rows.length > 1 ? (
          <>
            <Tooltip label="Previous page">
              <Button
                size="icon"
                variant="subtle"
                disabled={index <= 0}
                onClick={() => {
                  const previous = rows[index - 1];
                  if (previous) onNavigate(previous.id);
                }}
                aria-label="Previous page"
              >
                <ChevronUp size={16} />
              </Button>
            </Tooltip>
            <Tooltip label="Next page">
              <Button
                size="icon"
                variant="subtle"
                disabled={index >= rows.length - 1}
                onClick={() => {
                  const next = rows[index + 1];
                  if (next) onNavigate(next.id);
                }}
                aria-label="Next page"
              >
                <ChevronDown size={16} />
              </Button>
            </Tooltip>
          </>
        ) : null}
        {isTemplate ? (
          <span className="ml-2 shrink-0 rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-0.5 text-[11px] font-medium leading-[16px] text-[var(--text-secondary)]">
            Template
          </span>
        ) : null}
        {isTemplate && canEdit ? (
          <Button size="sm" variant="subtle" onClick={() => setLayoutOpen(true)}>
            <LayoutTemplate size={14} />
            <span className="hidden sm:inline">Customize layout</span>
            <span className="sr-only sm:hidden">Customize layout</span>
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="subtle"
          className="ml-auto"
          onClick={() => router.push(`/${pageId}`)}
        >
          <Maximize2 size={14} />
          <span className="hidden sm:inline">Open as full page</span>
          <span className="sr-only sm:hidden">Open as full page</span>
        </Button>
      </div>

      <div className="easel-touch-scroll flex-1 overflow-y-auto easel-scroll px-5 py-6 sm:px-10 sm:py-8">
        <div className="mb-4 flex items-center gap-2">
          {icon ? <PageIcon icon={icon} size={isMobile ? 32 : 40} /> : null}
          <QuickAddField
            key={pageId}
            ref={quickTitle}
            dateProperty={store.view?.options.dateProperty ?? null}
            // A row being named for the first time reads quick add ("Standup fri 9am @ada").
            disabled={isTemplate || !row || !!title.trim()}
          >
            <PeekTitle
              title={title}
              placeholder={isTemplate ? "Untitled template" : "Untitled"}
              readOnly={databaseContext.readOnly || (!loadedRow && !fetched)}
              // A row opened while still untitled (calendar "+", timeline "New") is waiting for
              // its name, so the caret goes straight to the title.
              focusIfUntitled
              onCommit={(text) => {
                const propertyId = databaseContext.database.titlePropertyId;
                const target = loadedRow ? databaseContext : fetchedContext;
                const read = quickTitle.current?.read(text, row?.values);
                if (!read?.count) {
                  void target.updateValue(pageId, propertyId, plainToInline(text));
                  return;
                }
                const values = { [propertyId]: plainToInline(read.title), ...read.values };
                if (loadedRow) void target.writeCells([{ pageId, values }]);
                else
                  for (const [id, value] of Object.entries(values))
                    void target.updateValue(pageId, id, value);
              }}
            />
          </QuickAddField>
        </div>
        <RowLayoutView
          layout={layout}
          // An email is read, not discussed: no comment thread under it.
          discussion={isMail ? null : <PageDiscussion pageId={pageId} readOnly={!canEdit} />}
          group={(ids, section) => {
            const strip = (r: RowDTO) => (
              <PropertiesStrip
                store={store}
                row={r}
                propertyIds={ids}
                showIcons={layout.options.propertyIcons}
                controls={section?.id === layout.sections.find((x) => x.type === "properties")?.id}
              />
            );
            if (loadedRow) return strip(loadedRow);
            if (fetched)
              return (
                <DatabaseContext.Provider value={fetchedContext}>
                  {strip(fetched)}
                </DatabaseContext.Provider>
              );
            return null;
          }}
          content={
            <>
              {store.database?.pageId ? (
                <MailEmailSlot pageId={pageId} databaseId={store.database.pageId} />
              ) : null}
              {isMail ? null : (
                <div className="mt-6 border-t border-[var(--border)] pt-4">
                  {document === null ? (
                    <PageBodySkeleton />
                  ) : canEdit ? (
                    <PageEditor
                      pageId={pageId}
                      user={currentUser}
                      initialContent={document}
                      editable
                      aiDock
                    />
                  ) : (
                    <ReadOnlyEditor content={document} />
                  )}
                </div>
              )}
            </>
          }
        />
      </div>
    </div>
  );

  const layoutDialog = layoutOpen ? (
    <RowLayoutDialog store={store} previewRowId={pageId} onClose={() => setLayoutOpen(false)} />
  ) : null;

  // On a phone there is no room beside the rows, so both peek modes take over
  // the screen. `fullScreenOnMobile` keeps the editor at a usable height.
  if (mode === "center" || isMobile)
    return (
      <Dialog open={!closing} onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          maxWidth={960}
          className={isMobile ? undefined : "h-[85vh]"}
          fullScreenOnMobile
          hideClose
          // Focus the dialog itself rather than its Close button, whose tooltip would open and
          // take the first Escape.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.target as HTMLElement | null)?.focus?.({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            const back = returnTo.current;
            if (!back?.isConnected) return;
            event.preventDefault();
            back.focus({ preventScroll: true });
          }}
          aria-label={title || "Untitled"}
          aria-describedby={undefined}
        >
          {body}
          {layoutDialog}
        </DialogContent>
      </Dialog>
    );

  // Portalled to the body. A linked view lives inside a block of the host page's editor, and a
  // peek left in that DOM subtree would nest this row's editor inside the host's: the host's
  // ProseMirror view then sees the inner editor's events, selection and mutations as its own.
  return createPortal(
    <aside
      ref={asideRef}
      data-state={closing ? "closed" : "open"}
      aria-label={title || "Untitled"}
      tabIndex={-1}
      className="easel-peek fixed right-0 top-0 z-40 h-dvh w-[min(720px,50vw)] border-l border-[var(--border)] bg-[var(--bg-primary)]"
      style={{ boxShadow: "var(--shadow-popover)" }}
      // React events still bubble along the component tree into the host editor's handlers.
      // Stopping them also keeps them from the window listener above, so Escape is handled
      // here too: with focus in the peek, it closes the peek unless a field or menu has it.
      onKeyDown={(e) => {
        e.stopPropagation();
        const target = e.target as HTMLElement;
        if (
          e.key === "Escape" &&
          !e.defaultPrevented &&
          !isMobile &&
          !target.closest(
            "input, textarea, [contenteditable='true'], [data-radix-popper-content-wrapper], [role='dialog'], [role='menu'], [role='listbox']",
          )
        )
          onClose();
      }}
      onKeyUp={(e) => e.stopPropagation()}
      onPaste={(e) => e.stopPropagation()}
      onCopy={(e) => e.stopPropagation()}
      onCut={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {body}
      {layoutDialog}
    </aside>,
    window.document.body,
  );
}

/** The open row's title, edited in place as in Notion's peek. */
function PeekTitle({
  title,
  placeholder,
  readOnly,
  focusIfUntitled = false,
  onCommit,
}: {
  title: string;
  placeholder: string;
  readOnly: boolean;
  /** Put the caret in the title when the row opens without one. */
  focusIfUntitled?: boolean;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState(title);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const autoFocused = useRef(false);
  useEffect(() => setDraft(title), [title]);
  // Once the row is known (editable) and only if it has no title yet.
  const wantsFocus = focusIfUntitled && !readOnly && !title.trim();
  useEffect(() => {
    if (!wantsFocus || autoFocused.current) return;
    autoFocused.current = true;
    ref.current?.focus({ preventScroll: true });
  }, [wantsFocus]);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "0px";
    node.style.height = `${node.scrollHeight}px`;
  }, [draft]);
  const commit = () => {
    const next = draft.replace(/\s+/g, " ").trim();
    if (next !== title.trim()) onCommit(next);
  };
  return (
    <textarea
      ref={ref}
      rows={1}
      value={draft}
      readOnly={readOnly}
      placeholder={placeholder}
      aria-label="Title"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          setDraft(title);
          requestAnimationFrame(() => ref.current?.blur());
        }
      }}
      className="min-w-0 flex-1 resize-none overflow-hidden bg-transparent text-[24px] font-bold leading-tight tracking-[-0.01em] outline-none placeholder:text-[var(--text-quaternary)] sm:text-[32px]"
    />
  );
}
