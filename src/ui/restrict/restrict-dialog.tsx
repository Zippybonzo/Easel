"use client";

import { cn } from "@/lib/cn";
import { rankPeople } from "@/lib/rank-people";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Check, Eye, EyeOff, Lock, Users, X } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { useEffect, useId, useMemo, useRef, useState } from "react";

/**
 * Who can open some rows or records (docs/permissions.md, "Restricted pages" and "Restricted
 * records"): one dialog for one row or a whole selection, in databases and bases. Pick how the
 * rest of the workspace sees them, then the people added; applying makes every one of them the
 * same. Shared by the row menu, the bulk bar and a base record's panel.
 */

export type RestrictMode = "off" | "hidden" | "comment";
export type RestrictPerson = { id: string; name: string; avatarUrl: string | null };
export type RestrictState = { mode: RestrictMode; people: RestrictPerson[] };

const MODES: {
  mode: RestrictMode;
  label: string;
  description: (noun: string, many: boolean) => string;
  icon: typeof Lock;
}[] = [
  {
    mode: "off",
    label: "Everyone with access",
    description: (noun, many) => `Anyone who can open the ${noun} can open ${many ? "them" : "it"}`,
    icon: Users,
  },
  {
    mode: "hidden",
    label: "Only people added",
    description: () => "Hidden from everyone else, workspace owners included",
    icon: EyeOff,
  },
  {
    mode: "comment",
    label: "Others can only view",
    description: () => "Everyone else can read and suggest; only people added can edit",
    icon: Eye,
  },
];

export function RestrictDialog({
  open,
  onOpenChange,
  count,
  noun,
  container,
  me,
  candidates,
  load,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** How many rows or records this applies to. */
  count: number;
  noun: { one: string; many: string };
  /** What they live in, for "anyone who can open the database". */
  container: string;
  me: RestrictPerson;
  /** Everyone who could be added. */
  candidates: RestrictPerson[];
  /** Their settings now, one per row or record. */
  load: () => Promise<RestrictState[]>;
  onApply: (state: { mode: RestrictMode; members: string[] }) => Promise<void>;
}) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [mixed, setMixed] = useState(false);
  const [mode, setMode] = useState<RestrictMode>("off");
  const [people, setPeople] = useState<RestrictPerson[]>([]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [saving, setSaving] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const loadRef = useRef(load);
  loadRef.current = load;

  // What they share now: the mode and people they have in common, or a fresh start.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    setQuery("");
    loadRef
      .current()
      .then((states) => {
        if (!live) return;
        const first = states[0];
        const same =
          !!first &&
          states.every(
            (s) =>
              s.mode === first.mode &&
              s.people
                .map((p) => p.id)
                .sort()
                .join() ===
                first.people
                  .map((p) => p.id)
                  .sort()
                  .join(),
          );
        setMixed(states.length > 1 && !same);
        setMode(same && first ? first.mode : "off");
        setPeople(same && first ? first.people.filter((p) => p.id !== me.id) : []);
      })
      .catch(() => {
        if (live) setMode("off");
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [open, me.id]);

  const restricted = mode !== "off";
  const suggestions = useMemo(() => {
    const taken = new Set([me.id, ...people.map((p) => p.id)]);
    const available = candidates.filter((c) => !taken.has(c.id));
    return rankPeople(available, query.trim(), { present: [], involved: [], recent: [] }).slice(
      0,
      6,
    );
  }, [candidates, people, query, me.id]);
  const highlighted = Math.min(active, Math.max(suggestions.length - 1, 0));

  const add = (person: RestrictPerson) => {
    setPeople((list) => (list.some((p) => p.id === person.id) ? list : [...list, person]));
    setQuery("");
    setActive(0);
    searchRef.current?.focus();
  };

  const apply = async () => {
    setSaving(true);
    try {
      await onApply({ mode, members: restricted ? people.map((p) => p.id) : [] });
      onOpenChange(false);
      const many = count === 1 ? `this ${noun.one}` : `${count} ${noun.many}`;
      toast(
        mode === "off"
          ? `Anyone with access can open ${many} again`
          : mode === "hidden"
            ? `Only the people added can open ${many}`
            : `Only the people added can edit ${many}`,
      );
    } catch (e) {
      toast((e as Error).message || "Couldn’t change who can open them", { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const title =
    count === 1 ? `Who can open this ${noun.one}` : `Who can open ${count} ${noun.many}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={460}>
        <DialogHeader
          title={
            <span className="flex items-center gap-2.5">
              <span
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-[8px] transition-colors duration-(--dur-fade)",
                  restricted
                    ? "bg-[var(--accent-fill)] text-white"
                    : "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
                )}
              >
                <Lock size={15} />
              </span>
              {title}
            </span>
          }
          description={
            mixed
              ? `They’re set differently now. Applying gives all ${count} the same access.`
              : undefined
          }
        />
        <DialogBody className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Access" className="flex flex-col gap-1.5">
            {MODES.map((m) => {
              const Icon = m.icon;
              const selected = mode === m.mode;
              return (
                <button
                  key={m.mode}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={loading}
                  onClick={() => setMode(m.mode)}
                  className={cn(
                    "easel-hover group flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-left outline-none transition-[background-color,box-shadow] duration-(--dur-fade) focus-visible:shadow-[var(--shadow-focus)]",
                    selected
                      ? "bg-[var(--accent-bg)] shadow-[inset_0_0_0_1px_var(--accent)]"
                      : "shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors duration-(--dur-fade)",
                      selected
                        ? "bg-[var(--accent-fill)] text-white"
                        : "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
                    )}
                  >
                    <Icon size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium">{m.label}</span>
                    <span className="block text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
                      {m.description(container, count > 1)}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-[background-color,box-shadow] duration-(--dur-fade)",
                      selected
                        ? "bg-[var(--accent-fill)] text-white"
                        : "shadow-[inset_0_0_0_1.5px_var(--border-strong)]",
                    )}
                  >
                    {selected ? <Check size={10} strokeWidth={3} /> : null}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="easel-collapse-rows" data-open={restricted} inert={!restricted}>
            <div className="min-h-0 overflow-hidden">
              <div className="flex flex-col gap-2 px-0.5 pb-0.5">
                <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                  People added
                </div>
                {loading ? (
                  <Skeleton className="h-9 w-full" radius={8} />
                ) : (
                  <div
                    className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-[8px] bg-[var(--bg-input)] p-1.5 shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]"
                    onClick={() => searchRef.current?.focus()}
                  >
                    <span className="flex h-6 items-center gap-1.5 rounded-full bg-[var(--bg-hover)] pl-0.5 pr-2 text-[13px]">
                      <Avatar name={me.name} src={me.avatarUrl} userId={me.id} size={20} />
                      {me.name}
                      <span className="text-[var(--text-tertiary)]">· you</span>
                    </span>
                    {people.map((p) => (
                      <span
                        key={p.id}
                        className="easel-fade flex h-6 items-center gap-1.5 rounded-full bg-[var(--bg-hover)] pl-0.5 pr-0.5 text-[13px]"
                      >
                        <Avatar name={p.name} src={p.avatarUrl} userId={p.id} size={20} />
                        {p.name}
                        <button
                          type="button"
                          aria-label={`Remove ${p.name}`}
                          className="easel-hover flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPeople((list) => list.filter((x) => x.id !== p.id));
                          }}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                    <input
                      ref={searchRef}
                      data-bare
                      value={query}
                      placeholder={people.length ? "Add more…" : "Add people…"}
                      aria-label="Add people"
                      role="combobox"
                      aria-expanded={!!query.trim() && suggestions.length > 0}
                      aria-controls={listId}
                      aria-activedescendant={
                        query.trim() && suggestions.length ? `${listId}-${highlighted}` : undefined
                      }
                      className="h-6 min-w-[120px] flex-1 bg-transparent px-1 text-[13px] outline-none"
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setActive(0);
                      }}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                          e.preventDefault();
                          const step = e.key === "ArrowDown" ? 1 : -1;
                          setActive(
                            (highlighted + step + suggestions.length) %
                              Math.max(suggestions.length, 1),
                          );
                        } else if (e.key === "Enter" && suggestions[highlighted]) {
                          e.preventDefault();
                          add(suggestions[highlighted]!);
                        } else if (e.key === "Backspace" && !query && people.length) {
                          setPeople((list) => list.slice(0, -1));
                        }
                      }}
                    />
                  </div>
                )}
                {!loading ? (
                  <div
                    id={listId}
                    role="listbox"
                    aria-label={query.trim() ? "Matching people" : "Suggested people"}
                    className="flex flex-col"
                  >
                    {!query.trim() && suggestions.length ? (
                      <div className="px-1.5 pb-0.5 pt-1 text-[12px] text-[var(--text-tertiary)]">
                        Suggested
                      </div>
                    ) : null}
                    {suggestions.map((p, i) => (
                      <button
                        type="button"
                        key={p.id}
                        id={`${listId}-${i}`}
                        role="option"
                        aria-selected={i === highlighted}
                        tabIndex={-1}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseMove={() => i !== highlighted && setActive(i)}
                        onClick={() => add(p)}
                        className={cn(
                          "easel-hover flex h-8 items-center gap-2 rounded-[6px] px-1.5 text-left text-[14px]",
                          i === highlighted && query.trim() && "bg-[var(--bg-hover)]",
                          "hover:bg-[var(--bg-hover)]",
                        )}
                      >
                        <Avatar name={p.name} src={p.avatarUrl} userId={p.id} size={20} />
                        <span className="truncate">{p.name}</span>
                        <span className="ml-auto text-[12px] text-[var(--text-tertiary)]">
                          {mode === "hidden" ? "Can open and edit" : "Can edit"}
                        </span>
                      </button>
                    ))}
                    {query.trim() && !suggestions.length ? (
                      <div className="px-1.5 py-1.5 text-[13px] text-[var(--text-tertiary)]">
                        Nobody by that name in this workspace
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={loading}
            onClick={() => void apply()}
          >
            {restricted
              ? count === 1
                ? `Restrict ${noun.one}`
                : `Restrict ${count} ${noun.many}`
              : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
