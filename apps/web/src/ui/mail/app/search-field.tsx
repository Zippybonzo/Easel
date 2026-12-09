"use client";

import type { DatabaseStore } from "@/database/store";
import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import type { ContactDTO } from "@/lib/mail/types";
import { AtSign, Mail, Paperclip, Search, Star, Tag, User, X } from "@/ui/icons";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { avatarColour } from "../compose/recipient-field";
import { useMailApp } from "./context";
import { folderOf } from "./model";
import { OPERATORS, type SearchChip, chipKey, chipText, operatorOf } from "./search";

type Suggestion = {
  key: string;
  title: string;
  hint?: string;
  icon: React.ReactNode;
  /** Becomes a chip, or (for an operator) is typed into the field to finish. */
  chip?: SearchChip;
  complete?: string;
};

const face = (c: ContactDTO) =>
  c.avatarUrl ? (
    <img src={c.avatarUrl} alt="" className="h-5 w-5 rounded-full object-cover" />
  ) : (
    <span
      className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold uppercase text-white"
      style={{ background: avatarColour(c.address) }}
    >
      {(c.name || c.address).charAt(0)}
    </span>
  );

/**
 * The search box: type to search the open view; type a person, a label, or an operator
 * (`from:`, `to:`, `label:`, `has:`, `is:`) and pick a suggestion to turn it into a chip.
 * Backspace on an empty box takes the last chip off. Free text searches as you type.
 */
export function SearchField({
  store,
  inputRef,
  onClose,
}: {
  store: DatabaseStore;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onClose: () => void;
}) {
  const { boot, chips, setChips } = useMailApp();
  const [text, setText] = useState(store.localState.search ?? "");
  const [people, setPeople] = useState<ContactDTO[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const navigated = useRef(false);
  const listId = useId();
  const views = store.container?.views ?? [];
  const inAll = store.view ? folderOf(store.view) === "all" : false;
  const allMail = views.find((v) => folderOf(v) === "all");

  // Free text searches as you type; an operator being typed doesn't.
  const op = operatorOf(text);
  useEffect(() => {
    const timer = setTimeout(
      () => store.setLocalState((s) => ({ ...s, search: op ? "" : text.trim() })),
      180,
    );
    return () => clearTimeout(timer);
  }, [text]);

  const personQuery = op ? (op.op === "from" || op.op === "to" ? op.rest : null) : text.trim();
  useEffect(() => {
    if (personQuery === null || (!op && !personQuery)) return setPeople([]);
    let live = true;
    const timer = setTimeout(() => {
      apiGet<{ contacts: ContactDTO[] }>(`/api/mail/contacts?q=${encodeURIComponent(personQuery)}`)
        .then((r) => live && setPeople(r.contacts.slice(0, 5)))
        .catch(() => live && setPeople([]));
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [personQuery, !!op]);

  const suggestions = useMemo<Suggestion[]>(() => {
    const has = new Set(chips.map(chipKey));
    const out: Suggestion[] = [];
    const person = (c: ContactDTO, kind: "from" | "to"): Suggestion => ({
      key: `${kind}:${c.address}`,
      title: `${kind === "from" ? "From" : "To"} ${c.name || c.address}`,
      hint: c.name ? c.address : undefined,
      icon: face(c),
      chip: { kind, value: c.address, label: c.name || c.address },
    });
    const labelHits = (q: string) =>
      boot.labels
        .filter((l) => !q || l.name.toLowerCase().includes(q.toLowerCase()))
        .slice(0, 5)
        .map(
          (l): Suggestion => ({
            key: `label:${l.id}`,
            title: l.name,
            hint: "Label",
            icon: <Tag size={15} />,
            chip: { kind: "label", value: l.id, label: l.name, color: l.color },
          }),
        );
    const flags: Suggestion[] = [
      {
        key: "has:attachment",
        title: "Has attachment",
        icon: <Paperclip size={15} />,
        chip: { kind: "has", value: "attachment", label: "Has attachment" },
      },
      {
        key: "is:unread",
        title: "Unread",
        icon: <Mail size={15} />,
        chip: { kind: "is", value: "unread", label: "Unread" },
      },
      {
        key: "is:read",
        title: "Read",
        icon: <Mail size={15} />,
        chip: { kind: "is", value: "read", label: "Read" },
      },
      {
        key: "is:starred",
        title: "Starred",
        icon: <Star size={15} />,
        chip: { kind: "is", value: "starred", label: "Starred" },
      },
    ];
    if (op) {
      if (op.op === "from" || op.op === "to") {
        out.push(...people.map((c) => person(c, op.op as "from" | "to")));
        if (op.rest && !people.some((c) => c.address === op.rest))
          out.push({
            key: `${op.op}:typed`,
            title: `${op.op === "from" ? "From" : "To"} “${op.rest}”`,
            icon: <AtSign size={15} />,
            chip: { kind: op.op, value: op.rest, label: op.rest },
          });
      } else if (op.op === "label") out.push(...labelHits(op.rest));
      else if (op.op === "has") out.push(flags[0]!);
      else if (op.op === "is")
        out.push(
          ...flags.slice(1).filter((f) => !op.rest || f.title.toLowerCase().startsWith(op.rest)),
        );
    } else if (text.trim()) {
      out.push(...people.slice(0, 3).map((c) => person(c, "from")));
      out.push(...labelHits(text.trim()).slice(0, 2));
      out.push(...flags.filter((f) => f.title.toLowerCase().startsWith(text.trim().toLowerCase())));
    } else {
      out.push(
        ...OPERATORS.map((o) => ({
          key: `op:${o}`,
          title: o,
          hint:
            o === "from:"
              ? "who sent it"
              : o === "to:"
                ? "who it went to"
                : o === "label:"
                  ? "a label"
                  : o === "has:"
                    ? "attachment"
                    : "unread, read, starred",
          icon: o === "from:" || o === "to:" ? <User size={15} /> : <Search size={15} />,
          complete: o,
        })),
      );
    }
    return out.filter((s) => !s.chip || !has.has(chipKey(s.chip)));
  }, [op?.op, op?.rest, text, people, boot.labels, chips]);

  useEffect(() => setActive(0), [suggestions.length, text]);

  const pick = (s: Suggestion) => {
    if (s.complete) {
      setText(s.complete);
      inputRef.current?.focus();
      return;
    }
    if (s.chip) {
      setChips([...chips, s.chip]);
      setText("");
      store.setLocalState((st) => ({ ...st, search: "" }));
    }
    inputRef.current?.focus();
  };

  const clearAll = () => {
    setChips([]);
    setText("");
    store.setLocalState((s) => ({ ...s, search: "" }));
    onClose();
  };

  return (
    <div className="relative min-w-0 flex-1">
      <label className="flex min-h-8 min-w-0 flex-wrap items-center gap-1 rounded-[6px] bg-[var(--bg-hover)] px-2 py-1">
        <Search size={15} className="mr-0.5 shrink-0 text-[var(--text-tertiary)]" />
        {chips.map((c) => (
          <span
            key={chipKey(c)}
            className="inline-flex h-6 max-w-[220px] items-center gap-1 rounded-[5px] pl-1.5 pr-0.5 text-[13px]"
            style={
              c.kind === "label"
                ? { background: chipVar(c.color), color: chipTextVar(c.color) }
                : { background: "var(--bg-primary)", boxShadow: "inset 0 0 0 1px var(--border)" }
            }
          >
            <span className="truncate">{chipText(c)}</span>
            <button
              type="button"
              aria-label={`Remove ${chipText(c)}`}
              onClick={() => setChips(chips.filter((x) => chipKey(x) !== chipKey(c)))}
              className="flex h-4 w-4 items-center justify-center rounded-[3px] opacity-60 hover:bg-[var(--bg-hover)] hover:opacity-100"
            >
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={text}
          data-bare=""
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            const current = open ? suggestions[active] : undefined;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!suggestions.length) return;
              navigated.current = true;
              setOpen(true);
              setActive(
                (i) =>
                  (i + (e.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length,
              );
            } else if (e.key === "Tab" && current && !e.shiftKey) {
              e.preventDefault();
              pick(current);
            } else if (e.key === "Enter") {
              e.preventDefault();
              // Plain text is already searched; Enter takes a suggestion only when asked to.
              if (current && (op || navigated.current || !text.trim())) pick(current);
              else setOpen(false);
              navigated.current = false;
            } else if (e.key === "Backspace" && !text && chips.length) {
              e.preventDefault();
              setChips(chips.slice(0, -1));
            } else if (e.key === "Escape") {
              e.preventDefault();
              if (open && suggestions.length) setOpen(false);
              else {
                clearAll();
                e.currentTarget.blur();
              }
            }
          }}
          placeholder={
            chips.length ? "" : `Search ${store.view?.name ?? "mail"}, or from: label: is:`
          }
          aria-label="Search mail"
          role="combobox"
          aria-controls={listId}
          aria-expanded={open && suggestions.length > 0}
          autoComplete="off"
          spellCheck={false}
          className="h-6 min-w-[120px] flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
        />
        {!inAll && allMail && (chips.length || text.trim()) ? (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => store.setViewId(allMail.id)}
            className="shrink-0 rounded-[4px] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)]"
          >
            Search all mail
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Close search"
          onMouseDown={(e) => e.preventDefault()}
          onClick={clearAll}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
        >
          <X size={13} />
        </button>
      </label>
      {open && suggestions.length ? (
        <div
          id={listId}
          role="listbox"
          className="easel-popper absolute left-0 top-full z-30 mt-1 w-[min(420px,100%)] rounded-[8px] bg-[var(--bg-primary)] p-1 text-[14px]"
          style={{ boxShadow: "var(--shadow-popover)" }}
        >
          {suggestions.map((s, i) => (
            <button
              key={s.key}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(s)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left",
                i === active && "bg-[var(--bg-hover)]",
              )}
            >
              <span className="flex w-5 shrink-0 justify-center text-[var(--text-secondary)]">
                {s.icon}
              </span>
              <span
                className={cn("min-w-0 flex-1 truncate", s.complete && "font-mono text-[13px]")}
              >
                {s.title}
              </span>
              {s.hint ? (
                <span className="shrink-0 truncate text-[12px] text-[var(--text-tertiary)]">
                  {s.hint}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
