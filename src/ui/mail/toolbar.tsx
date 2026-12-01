"use client";

import { cn } from "@/lib/cn";
import type {
  AccountDTO,
  LabelDTO,
  TableColumn,
  ViewFilter,
  ViewGroup,
  ViewSort,
} from "@/lib/mail/types";
import {
  ALL_COLUMNS,
  COLUMN_LABELS,
  GROUP_LABELS,
  type ViewState,
  filterChips,
} from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import {
  ArrowDownUp,
  AtSign,
  Check,
  Columns3,
  Layers,
  ListFilter,
  Paperclip,
  Plus,
  Search,
  Star,
  Table2,
  Tag,
  User,
  X,
} from "@/ui/icons";
import { List } from "@/ui/icons";
import { Mail } from "@/ui/icons";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { type ReactNode, useState } from "react";
import { ColorDot, LabelChip } from "./bits";

const pill =
  "easel-hover easel-press inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] data-[state=open]:bg-[var(--bg-hover)]";

export function LayoutToggle({
  layout,
  onChange,
}: { layout: ViewState["layout"]; onChange: (l: ViewState["layout"]) => void }) {
  return (
    <div
      className="flex rounded-[6px] bg-[var(--bg-hover)] p-0.5"
      role="radiogroup"
      aria-label="Layout"
    >
      {(
        [
          ["list", "List", <List key="l" size={14} />],
          ["table", "Table", <Table2 key="t" size={14} />],
        ] as const
      ).map(([id, label, icon]) => (
        <Tooltip key={id} label={`${label} layout`}>
          <button
            type="button"
            role="radio"
            aria-checked={layout === id}
            onClick={() => onChange(id)}
            className={cn(
              "flex h-6 items-center gap-1 rounded-[4px] px-2 text-[13px] font-medium transition-colors duration-(--dur-fade)",
              layout === id
                ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.1)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            {icon}
            <span className="hidden lg:inline">{label}</span>
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

export function SortMenu({ sort, onChange }: { sort: ViewSort; onChange: (s: ViewSort) => void }) {
  return (
    <Menu>
      <Tooltip label="Sort">
        <MenuTrigger asChild>
          <button type="button" className={pill} aria-label="Sort">
            <ArrowDownUp size={14} />
            <span className="hidden xl:inline">{sort === "newest" ? "Newest" : "Oldest"}</span>
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end">
        <MenuRadioGroup value={sort} onValueChange={(v) => onChange(v as ViewSort)}>
          <MenuRadioItem value="newest">Newest first</MenuRadioItem>
          <MenuRadioItem value="oldest">Oldest first</MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

export function GroupMenu({
  group,
  onChange,
}: { group: ViewGroup; onChange: (g: ViewGroup) => void }) {
  return (
    <Menu>
      <Tooltip label="Group by">
        <MenuTrigger asChild>
          <button type="button" className={pill} aria-label="Group by">
            <Layers size={14} />
            <span className="hidden xl:inline">
              {group === "none" ? "Group" : GROUP_LABELS[group]}
            </span>
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end">
        <MenuLabel>Group by</MenuLabel>
        <MenuRadioGroup value={group} onValueChange={(v) => onChange(v as ViewGroup)}>
          {(Object.keys(GROUP_LABELS) as ViewGroup[]).map((g) => (
            <MenuRadioItem key={g} value={g}>
              {GROUP_LABELS[g]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

export function ColumnsMenu({
  columns,
  onChange,
}: { columns: TableColumn[]; onChange: (c: TableColumn[]) => void }) {
  return (
    <Menu>
      <Tooltip label="Properties">
        <MenuTrigger asChild>
          <button type="button" className={pill} aria-label="Properties">
            <Columns3 size={14} />
            <span className="hidden xl:inline">Properties</span>
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end">
        <MenuLabel>Show in table</MenuLabel>
        {ALL_COLUMNS.map((c) => (
          <MenuCheckboxItem
            key={c}
            checked={columns.includes(c)}
            // Subject is the row's name: a table without it has nothing to read.
            disabled={c === "subject"}
            onCheckedChange={(on) =>
              onChange(on ? [...columns, c] : columns.filter((x) => x !== c))
            }
          >
            {COLUMN_LABELS[c]}
          </MenuCheckboxItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

/** "+ Filter": the properties you can filter by, then the value. */
function AddFilter({
  filter,
  labels,
  accounts,
  onChange,
}: {
  filter: ViewFilter;
  labels: LabelDTO[];
  accounts: AccountDTO[];
  onChange: (f: ViewFilter) => void;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"root" | "label" | "account" | "from">("root");
  const [from, setFrom] = useState("");
  const close = () => {
    setOpen(false);
    setStep("root");
    setFrom("");
  };
  const item = (icon: ReactNode, text: string, run: () => void, checked?: boolean) => (
    <button
      type="button"
      onClick={run}
      className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
    >
      <span className="text-[var(--text-tertiary)]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{text}</span>
      {checked ? <Check size={14} className="text-[var(--text-secondary)]" /> : null}
    </button>
  );
  return (
    <Popover open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <PopoverTrigger asChild>
        <button type="button" className={pill}>
          <Plus size={13} /> Filter
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[240px] p-1">
        {step === "root" ? (
          <>
            {item(<Tag size={14} />, "Label", () => setStep("label"))}
            {accounts.length > 1
              ? item(<AtSign size={14} />, "Account", () => setStep("account"))
              : null}
            {item(<User size={14} />, "From", () => setStep("from"))}
            <div className="my-1 h-px bg-[var(--border)]" />
            {item(
              <Mail size={14} />,
              "Unread",
              () => {
                onChange({ ...filter, unread: !filter.unread || undefined });
                close();
              },
              !!filter.unread,
            )}
            {item(
              <Star size={14} />,
              "Starred",
              () => {
                onChange({ ...filter, starred: !filter.starred || undefined });
                close();
              },
              !!filter.starred,
            )}
            {item(
              <Paperclip size={14} />,
              "Has attachment",
              () => {
                onChange({ ...filter, hasAttachment: !filter.hasAttachment || undefined });
                close();
              },
              !!filter.hasAttachment,
            )}
          </>
        ) : step === "label" ? (
          <div className="max-h-[260px] overflow-y-auto">
            {labels.length ? (
              labels.map((l) => {
                const on = filter.labelIds?.includes(l.id);
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => {
                      const set = new Set(filter.labelIds ?? []);
                      on ? set.delete(l.id) : set.add(l.id);
                      onChange({ ...filter, labelIds: [...set] });
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 hover:bg-[var(--bg-hover)]"
                  >
                    <LabelChip label={l} auto={l.auto} />
                    {on ? (
                      <Check size={14} className="ml-auto text-[var(--text-secondary)]" />
                    ) : null}
                  </button>
                );
              })
            ) : (
              <p className="px-2 py-3 text-[13px] text-[var(--text-tertiary)]">
                No labels to filter by yet.
              </p>
            )}
          </div>
        ) : step === "account" ? (
          accounts.map((a) =>
            item(
              <ColorDot color={a.color} />,
              a.address,
              () => {
                onChange({ ...filter, accountId: a.id });
                close();
              },
              filter.accountId === a.id,
            ),
          )
        ) : (
          <form
            className="p-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (from.trim()) onChange({ ...filter, from: from.trim() });
              close();
            }}
          >
            <input
              autoFocus
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              placeholder="Name or address…"
              className="h-8 w-full rounded-[6px] border border-[var(--border-strong)] bg-transparent px-2 text-[14px] outline-none focus:border-[var(--accent)]"
            />
          </form>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Filters as chips, the way a database shows them, plus Save as view / Update view when what is
 * on screen is no longer what was saved.
 */
export function FilterBar({
  state,
  labels,
  accounts,
  dirty,
  isSavedView,
  onFilter,
  onSave,
  onReset,
}: {
  state: ViewState;
  labels: LabelDTO[];
  accounts: AccountDTO[];
  dirty: boolean;
  isSavedView: boolean;
  onFilter: (f: ViewFilter) => void;
  onSave: () => void;
  onReset: () => void;
}) {
  const chips = filterChips(state.filter, { labels, accounts });
  if (!chips.length && !dirty && state.layout === "list") return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-3 py-1.5">
      <ListFilter size={14} className="mr-0.5 text-[var(--text-tertiary)]" aria-hidden />
      {chips.map((chip) => (
        <span
          key={chip.id}
          className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--border-strong)] pl-2 pr-1 text-[13px]"
        >
          {chip.color ? <ColorDot color={chip.color} size={7} /> : null}
          <span className="max-w-[180px] truncate">{chip.label}</span>
          <button
            type="button"
            aria-label={`Remove filter ${chip.label}`}
            onClick={() => onFilter(chip.clear(state.filter))}
            className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          >
            <X size={11} />
          </button>
        </span>
      ))}
      <AddFilter filter={state.filter} labels={labels} accounts={accounts} onChange={onFilter} />
      {dirty ? (
        <span className="ml-auto flex items-center gap-1">
          <Button size="xs" variant="subtle" onClick={onReset}>
            Reset
          </Button>
          <Button size="xs" variant="softPrimary" onClick={onSave}>
            {isSavedView ? "Update view" : "Save as view"}
          </Button>
        </span>
      ) : null}
    </div>
  );
}

export function SearchBox({
  value,
  onChange,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className="relative flex h-7 w-[180px] items-center sm:w-[220px]">
      <Search
        size={14}
        className="pointer-events-none absolute left-2 text-[var(--text-tertiary)]"
      />
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (value) onChange("");
            else (e.target as HTMLInputElement).blur();
          }
        }}
        placeholder="Search mail"
        aria-label="Search mail"
        className="h-7 w-full rounded-[6px] bg-[var(--bg-hover)] pl-7 pr-7 text-[14px] outline-none transition-[box-shadow] duration-(--dur-fade) placeholder:text-[var(--text-tertiary)] focus:bg-[var(--bg-primary)] focus:shadow-[0_0_0_1px_var(--accent)]"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange("")}
          className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          <X size={12} />
        </button>
      ) : null}
    </label>
  );
}
