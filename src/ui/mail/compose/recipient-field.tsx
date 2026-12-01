"use client";

import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import type { ContactDTO, Recipient } from "@/lib/mail/types";
import { X } from "@/ui/icons";
import { useEffect, useId, useRef, useState } from "react";
import { isValidAddress, mergeRecipients, parseRecipients, recipientLabel } from "./recipients";

/**
 * To, Cc or Bcc: chips for what is committed, a text field for what is being typed. Comma,
 * semicolon, space, Enter, Tab and leaving the field commit; Backspace on an empty field takes
 * the last chip back into the field to edit; a paste of many addresses becomes many chips.
 */
/** Pictures seen in suggestions, so a chip can show the same face once it is picked. */
const avatars = new Map<string, string>();

function Face({
  address,
  name,
  size,
  invalid,
}: {
  address: string;
  name?: string | null;
  size: number;
  invalid?: boolean;
}) {
  const src = avatars.get(address.toLowerCase());
  if (src && !invalid)
    return (
      <img
        src={src}
        alt=""
        aria-hidden
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full font-semibold uppercase text-white"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.45)),
        backgroundColor: invalid ? "var(--danger-text)" : avatarColour(address),
      }}
    >
      {(name?.trim() || address).charAt(0)}
    </span>
  );
}

export function RecipientField({
  label,
  value,
  onChange,
  inputRef,
  trailing,
  autoFocus,
}: {
  label: string;
  value: Recipient[];
  onChange: (next: Recipient[]) => void;
  inputRef?: React.Ref<HTMLInputElement>;
  trailing?: React.ReactNode;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const [suggestions, setSuggestions] = useState<ContactDTO[]>([]);
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const listId = useId();
  const local = useRef<HTMLInputElement | null>(null);
  const request = useRef(0);

  useEffect(() => {
    const q = text.trim();
    // Empty: the people written to most. Typing: anyone matching, best first.
    if (!focused || /[\s,;<>]/.test(q)) return setSuggestions([]);
    const id = ++request.current;
    const timer = setTimeout(
      () => {
        apiGet<{ contacts: ContactDTO[] }>(`/api/mail/contacts?q=${encodeURIComponent(q)}`)
          .then((res) => {
            if (id !== request.current) return;
            const have = new Set(value.map((r) => r.address.toLowerCase()));
            for (const c of res.contacts)
              if (c.avatarUrl) avatars.set(c.address.toLowerCase(), c.avatarUrl);
            setSuggestions(
              res.contacts.filter((c) => !have.has(c.address.toLowerCase())).slice(0, q ? 7 : 5),
            );
            setActive(0);
          })
          .catch(() => id === request.current && setSuggestions([]));
      },
      q ? 120 : 0,
    );
    return () => clearTimeout(timer);
  }, [text, focused, value]);

  const commit = (raw: string) => {
    const added = parseRecipients(raw);
    if (added.length) onChange(mergeRecipients(value, added));
    setText("");
    setSuggestions([]);
  };

  const pick = (c: ContactDTO) => {
    onChange(mergeRecipients(value, [{ address: c.address, name: c.name }]));
    setText("");
    setSuggestions([]);
    local.current?.focus();
  };

  const open = suggestions.length > 0 && focused;

  return (
    <div
      className="relative flex min-h-[38px] items-start gap-2 px-3 py-[5px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          local.current?.focus();
        }
      }}
    >
      <span className="w-[56px] shrink-0 select-none pt-[5px] text-[13px] text-[var(--text-tertiary)]">
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 py-[1px]">
        {value.map((r) => {
          const valid = isValidAddress(r.address);
          return (
            <span
              key={r.address}
              title={valid ? r.address : `${r.address} isn’t a valid address`}
              className={cn(
                "group/chip inline-flex h-[26px] max-w-full items-center gap-1.5 rounded-full border pl-[3px] pr-1 text-[13px]",
                valid
                  ? "border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
                  : "border-transparent bg-[var(--danger-bg,rgba(235,87,87,0.12))] text-[var(--danger-text)]",
              )}
            >
              <Face address={r.address} name={r.name} size={19} invalid={!valid} />
              <span className="truncate">{recipientLabel(r)}</span>
              <button
                type="button"
                tabIndex={-1}
                aria-label={`Remove ${r.address}`}
                className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-tertiary)] opacity-50 hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] group-hover/chip:opacity-100 max-md:opacity-100"
                onClick={() => onChange(value.filter((x) => x !== r))}
              >
                <X size={11} />
              </button>
            </span>
          );
        })}
        <input
          ref={(el) => {
            local.current = el;
            if (typeof inputRef === "function") inputRef(el);
            else if (inputRef)
              (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = el;
          }}
          value={text}
          autoFocus={autoFocus}
          aria-label={label}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          data-bare=""
          className="h-[26px] min-w-[80px] flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
          onChange={(e) => {
            const next = e.target.value;
            // A separator typed at the end commits what came before it.
            if (/[,;]$/.test(next) || (/\s$/.test(next) && next.includes("@"))) commit(next);
            else setText(next);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (text.trim()) commit(text);
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (!/[,;\n\s<]/.test(pasted.trim())) return;
            e.preventDefault();
            commit(`${text}${pasted}`);
          }}
          onKeyDown={(e) => {
            if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setActive(
                (i) =>
                  (i + (e.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length,
              );
            } else if ((e.key === "Enter" || e.key === "Tab") && open && !e.shiftKey) {
              e.preventDefault();
              pick(suggestions[active]!);
            } else if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) && text.trim()) {
              if (e.key === "Enter") e.preventDefault();
              commit(text);
            } else if (e.key === "Backspace" && !text && value.length) {
              e.preventDefault();
              const last = value[value.length - 1]!;
              onChange(value.slice(0, -1));
              setText(last.address);
            } else if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              setSuggestions([]);
            }
          }}
        />
      </div>
      {trailing ? (
        <div className="flex shrink-0 items-center gap-2 pt-[3px]">{trailing}</div>
      ) : null}
      {open ? (
        <div
          id={listId}
          role="listbox"
          className="easel-popper absolute left-[72px] top-full z-20 mt-1 max-h-[300px] w-[min(360px,calc(100%-48px))] overflow-y-auto rounded-[8px] bg-[var(--bg-primary)] p-1 text-[14px]"
          style={{ boxShadow: "var(--shadow-popover)" }}
        >
          {!text.trim() ? (
            <div className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
              People you write to
            </div>
          ) : null}
          {suggestions.map((c, i) => (
            <div key={c.address} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left",
                  i === active ? "bg-[var(--bg-hover)]" : "",
                )}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(c)}
              >
                <Face address={c.address} name={c.name} size={26} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[var(--text-primary)]">{c.name || c.address}</span>
                  {c.name ? (
                    <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                      {c.address}
                    </span>
                  ) : null}
                </span>
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A steady colour per address for the initial on a chip (the app's avatar palette). */
const AVATAR_COLOURS = [
  "#e16259",
  "#d9730d",
  "#cb912f",
  "#448361",
  "#337ea9",
  "#9065b0",
  "#c14c8a",
  "#787774",
];
export function avatarColour(address: string): string {
  let h = 0;
  for (const ch of address.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLOURS[h % AVATAR_COLOURS.length]!;
}
