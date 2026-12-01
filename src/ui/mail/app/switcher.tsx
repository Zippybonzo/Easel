"use client";

import type { ViewDTO } from "@/database/types";
import { ViewIcon } from "@/database/ui/view-icon";
import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import type { ContactDTO, ThreadRow } from "@/lib/mail/types";
import { Dialog, DialogContent } from "@/ui/dialog";
import { ArrowLeft, Keyboard, Search, Settings, SquarePen, Wand2 } from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { avatarColour } from "../compose/recipient-field";
import { useMailApp } from "./context";
import { lineDate } from "./model";

type Entry = {
  key: string;
  group: string;
  title: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
};

/**
 * Mail's quick switcher (⌘K): go to a view, a folder or a label, run an action, or find an email
 * or a person. A person searches mail from them; an email opens in the reader.
 */
export function MailSwitcher({
  open,
  onOpenChange,
  views,
  onView,
  onLabel,
  onSearchFrom,
  onShortcuts,
  workspaceSlug,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  views: ViewDTO[];
  onView: (id: string) => void;
  onLabel: (id: string) => void;
  onSearchFrom: (person: ContactDTO) => void;
  onShortcuts: () => void;
  workspaceSlug: string;
}) {
  const { boot, compose, editLabel, openSettings } = useMailApp();
  const [q, setQ] = useState("");
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [people, setPeople] = useState<ContactDTO[]>([]);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setActive(0);
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (!open || !term) {
      setThreads([]);
      setPeople([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      apiGet<{ threads: ThreadRow[] }>(
        `/api/mail/threads?folder=all&q=${encodeURIComponent(term)}&limit=6`,
      )
        .then((r) => live && setThreads(r.threads.slice(0, 6)))
        .catch(() => live && setThreads([]));
      apiGet<{ contacts: ContactDTO[] }>(`/api/mail/contacts?q=${encodeURIComponent(term)}`)
        .then((r) => live && setPeople(r.contacts.slice(0, 3)))
        .catch(() => live && setPeople([]));
    }, 140);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, open]);

  const entries = useMemo<Entry[]>(() => {
    const term = q.trim().toLowerCase();
    const match = (s: string) => !term || s.toLowerCase().includes(term);
    const close = (fn: () => void) => () => {
      onOpenChange(false);
      fn();
    };
    const out: Entry[] = [];
    for (const t of threads)
      out.push({
        key: `t:${t.id}`,
        group: "Emails",
        title: t.subject || "(no subject)",
        hint: `${t.people.map((p) => (p.outgoing ? "me" : p.name || p.address)).join(", ")} · ${lineDate(t.lastMessageAt)}`,
        icon: <SquarePen size={15} className="opacity-0" />,
        run: close(() => {
          void apiGet<{ rowId: string }>(`/api/mail/threads/${t.id}/row`).then((r) =>
            window.dispatchEvent(
              new CustomEvent("easel:mail-open", { detail: { rowId: r.rowId } }),
            ),
          );
        }),
      });
    for (const p of people)
      out.push({
        key: `p:${p.address}`,
        group: "People",
        title: p.name || p.address,
        hint: `Mail from ${p.name ? p.address : "them"}`,
        icon: p.avatarUrl ? (
          <img src={p.avatarUrl} alt="" className="h-5 w-5 rounded-full object-cover" />
        ) : (
          <span
            className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold uppercase text-white"
            style={{ background: avatarColour(p.address) }}
          >
            {(p.name || p.address).charAt(0)}
          </span>
        ),
        run: close(() => onSearchFrom(p)),
      });
    for (const v of views.filter((v) => match(v.name)))
      out.push({
        key: `v:${v.id}`,
        group: "Go to",
        title: v.name,
        icon: <ViewIcon view={v} size={16} />,
        run: close(() => onView(v.id)),
      });
    for (const l of boot.labels.filter((l) => match(l.name)))
      out.push({
        key: `l:${l.id}`,
        group: "Labels",
        title: l.name,
        icon: (
          <span
            className="h-3 w-3 rounded-[3px]"
            style={{
              background: chipVar(l.color),
              boxShadow: `inset 0 0 0 1px ${chipTextVar(l.color)}`,
            }}
          />
        ),
        run: close(() => onLabel(l.id)),
      });
    const actions: Entry[] = [
      {
        key: "a:new",
        group: "Actions",
        title: "New email",
        hint: "C",
        icon: <SquarePen size={15} />,
        run: close(compose),
      },
      {
        key: "a:search",
        group: "Actions",
        title: term ? `Search mail for “${q.trim()}”` : "Search mail",
        hint: "/",
        icon: <Search size={15} />,
        run: close(() =>
          window.dispatchEvent(
            new CustomEvent("easel:mail-search", { detail: { text: q.trim() } }),
          ),
        ),
      },
      ...(boot.ai
        ? [
            {
              key: "a:auto",
              group: "Actions",
              title: "New Auto label",
              icon: <Wand2 size={15} />,
              run: close(() => editLabel(null, true)),
            },
          ]
        : []),
      {
        key: "a:settings",
        group: "Actions",
        title: "Mail settings",
        icon: <Settings size={15} />,
        run: close(() => openSettings("general")),
      },
      {
        key: "a:keys",
        group: "Actions",
        title: "Keyboard shortcuts",
        hint: "?",
        icon: <Keyboard size={15} />,
        run: close(onShortcuts),
      },
      {
        key: "a:back",
        group: "Actions",
        title: "Back to workspace",
        icon: <ArrowLeft size={15} />,
        run: close(() => {
          window.location.href = `/w/${workspaceSlug}`;
        }),
      },
    ];
    out.push(...actions.filter((a) => match(a.title) || a.key === "a:search"));
    return out;
  }, [q, threads, people, views, boot.labels, boot.ai]);

  useEffect(() => setActive(0), [entries.length, q]);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        maxWidth={620}
        hideClose
        className="top-[18%] translate-y-0"
        aria-describedby={undefined}
      >
        <DialogPrimitive.Title className="sr-only">Mail quick switcher</DialogPrimitive.Title>
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4">
          <Search size={17} className="text-[var(--text-tertiary)]" />
          <input
            autoFocus
            value={q}
            data-bare=""
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!entries.length) return;
                setActive(
                  (i) => (i + (e.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length,
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                entries[active]?.run();
              }
            }}
            placeholder="Search mail, people, views and actions…"
            aria-label="Search mail, people, views and actions"
            className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
        <div
          ref={listRef}
          className="max-h-[min(440px,60vh)] overflow-y-auto p-1.5 easel-scroll"
          role="listbox"
        >
          {entries.map((e, i) => (
            <div key={e.key}>
              {e.group !== entries[i - 1]?.group ? (
                <div className="px-2 pb-1 pt-2 text-[12px] font-medium text-[var(--text-tertiary)]">
                  {e.group}
                </div>
              ) : null}
              <button
                type="button"
                role="option"
                data-index={i}
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={e.run}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left text-[14px]",
                  i === active && "bg-[var(--bg-hover)]",
                )}
              >
                {e.group === "Emails" ? null : (
                  <span className="flex w-5 shrink-0 justify-center text-[var(--text-secondary)]">
                    {e.icon}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{e.title}</span>
                {e.hint ? (
                  <span className="max-w-[45%] shrink-0 truncate text-[12px] text-[var(--text-tertiary)]">
                    {e.hint}
                  </span>
                ) : null}
              </button>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
