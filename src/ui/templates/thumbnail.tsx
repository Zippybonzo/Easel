"use client";

import { propertyIcons } from "@/database/ui/layout-meta";
import { cn } from "@/lib/cn";
import { bgColorVar, calloutIconVar, chipVar } from "@/lib/colors";
import type { MenuInput } from "@/lib/menu-entries";
import type { BuiltInTemplate, TemplateBlock } from "@/templates";
import {
  type DatabaseTemplate,
  type ResolvedSource,
  resolveDatabaseTemplate,
  seedTitle,
  seedValue,
} from "@/templates/databases";
import { Loader2 } from "@/ui/icons";
import { memo, useMemo } from "react";
import { Icon } from "../icon";
import { EntriesContextMenu } from "../menu-entries";

type Cell =
  | { kind: "chip"; text: string; color: string; status: boolean }
  | { kind: "text"; text: string }
  | { kind: "person" }
  | { kind: "empty" };

const shortDate = (text: string) => {
  const start = seedValue(text).split(" -> ")[0] ?? "";
  const date = new Date(start.length === 10 ? `${start}T00:00:00Z` : start);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

function cellFor(source: ResolvedSource, name: string, row: ResolvedSource["rows"][number]): Cell {
  const raw = row.values[name];
  const prop = source.properties.find((p) => p.name === name);
  if (!raw || !prop) return { kind: "empty" };
  if (prop.type === "person") return { kind: "person" };
  if (prop.options?.length) {
    const first = raw.split(",")[0]!.trim();
    const option = prop.options.find((o) => o.name === first);
    return {
      kind: "chip",
      text: first,
      color: option?.color ?? "default",
      status: prop.type === "status",
    };
  }
  if (prop.type === "date") return { kind: "text", text: shortDate(raw) };
  if (prop.type === "checkbox") return { kind: "text", text: raw === "yes" ? "☑" : "☐" };
  return { kind: "text", text: raw.replace(/^https?:\/\//, "") };
}

function MiniCell({ cell }: { cell: Cell }) {
  if (cell.kind === "chip")
    return (
      <span
        className={cn(
          "inline-flex min-w-0 max-w-full items-center gap-1 truncate px-1.5 text-[10.5px] leading-[16px] text-[var(--text-primary)]",
          cell.status ? "rounded-full" : "rounded-[3px]",
        )}
        style={{ background: chipVar(cell.color) }}
      >
        {cell.status ? (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{
              background: `var(--color-text-${cell.color === "default" ? "gray" : cell.color})`,
            }}
          />
        ) : null}
        <span className="truncate">{cell.text}</span>
      </span>
    );
  if (cell.kind === "person")
    return (
      <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-[var(--color-bg-orange)] ring-1 ring-[var(--border)]" />
    );
  if (cell.kind === "text")
    return <span className="truncate text-[11px] text-[var(--text-secondary)]">{cell.text}</span>;
  return null;
}

const visibleNames = (
  source: ResolvedSource,
  view: ResolvedSource["views"][number],
  limit: number,
) =>
  (view.properties ?? source.properties.map((p) => p.name))
    .filter((name) => {
      const prop = source.properties.find((p) => p.name === name);
      return (
        prop &&
        !["formula", "rollup", "files", "last_edited_time", "created_time", "created_by"].includes(
          prop.type,
        )
      );
    })
    .slice(0, limit);

function MiniTable({
  source,
  view,
}: { source: ResolvedSource; view: ResolvedSource["views"][number] }) {
  const names = visibleNames(source, view, 2);
  const columns = [
    { name: source.titleName, type: "title" },
    ...names.map((name) => ({ name, type: source.properties.find((p) => p.name === name)!.type })),
  ];
  const rows = source.rows.slice(0, 4);
  return (
    <div className="flex flex-col text-[11px]">
      <div className="grid grid-cols-[1.5fr_1fr_1fr] gap-2 border-b border-[var(--border)] pb-1.5 text-[var(--text-tertiary)]">
        {columns.map((c) => (
          <span key={c.name} className="flex min-w-0 items-center gap-1">
            <Icon name={propertyIcons[c.type] ?? "Square"} size={11} className="shrink-0" />
            <span className="truncate">{c.name}</span>
          </span>
        ))}
      </div>
      {rows.map((row) => (
        <div
          key={row.title}
          className="grid grid-cols-[1.5fr_1fr_1fr] items-center gap-2 border-b border-[var(--border)] py-[5px] last:border-b-0"
        >
          <span className="flex min-w-0 items-center gap-1 font-medium text-[var(--text-primary)]">
            {row.icon ? (
              <span className="shrink-0 text-[10px] text-[var(--emoji-ink)]">{row.icon}</span>
            ) : null}
            <span className="truncate">{seedTitle(row.title)}</span>
          </span>
          {names.map((name) => (
            <span key={name} className="flex min-w-0 items-center">
              <MiniCell cell={cellFor(source, name, row)} />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function MiniBoard({
  source,
  view,
}: { source: ResolvedSource; view: ResolvedSource["views"][number] }) {
  const group =
    source.properties.find((p) => p.name === view.group?.property) ??
    source.properties.find((p) => p.type === "status");
  const options = (group?.options ?? []).slice(0, 3);
  return (
    <div className="grid grid-cols-3 gap-2">
      {options.map((option) => {
        const rows = source.rows
          .filter((row) =>
            (row.values[group!.name] ?? "")
              .split(",")
              .map((s) => s.trim())
              .includes(option.name),
          )
          .slice(0, 2);
        return (
          <div key={option.name} className="flex min-w-0 flex-col gap-1.5">
            <MiniCell
              cell={{
                kind: "chip",
                text: option.name,
                color: option.color ?? "default",
                status: group!.type === "status",
              }}
            />
            {rows.map((row) => (
              <div
                key={row.title}
                className="rounded-[4px] bg-[var(--bg-primary)] px-1.5 py-1 text-[10.5px] font-medium leading-[14px] shadow-[var(--shadow-card)]"
              >
                <span className="line-clamp-2">{seedTitle(row.title)}</span>
              </div>
            ))}
            {rows.length ? null : <div className="h-6 rounded-[4px] bg-[var(--bg-hover)]" />}
          </div>
        );
      })}
    </div>
  );
}

function MiniCalendar({
  source,
  view,
}: { source: ResolvedSource; view: ResolvedSource["views"][number] }) {
  const date = view.date ?? source.properties.find((p) => p.type === "date")?.name ?? "";
  const today = new Date();
  const offsets = new Map<number, string>();
  for (const row of source.rows) {
    const raw = row.values[date];
    const match = raw ? /^([+-]\d+)d/.exec(raw) : null;
    if (match && !offsets.has(Number(match[1])))
      offsets.set(Number(match[1]), seedTitle(row.title));
  }
  const start = -today.getUTCDay() - 7;
  return (
    <div className="grid grid-cols-7 gap-px overflow-hidden rounded-[4px] bg-[var(--border)] text-[9.5px] tabular-nums">
      {Array.from({ length: 21 }, (_, i) => {
        const offset = start + i;
        const day = new Date(today);
        day.setUTCDate(today.getUTCDate() + offset);
        const event = offsets.get(offset);
        return (
          <div
            key={i}
            className="flex h-[30px] min-w-0 flex-col gap-0.5 bg-[var(--bg-primary)] px-1 pt-0.5"
          >
            <span
              className={cn(
                "leading-none",
                offset === 0 ? "font-semibold text-[var(--accent)]" : "text-[var(--text-tertiary)]",
              )}
            >
              {day.getUTCDate()}
            </span>
            {event ? (
              <span className="truncate rounded-[3px] bg-[var(--bg-hover)] px-0.5 leading-[12px] text-[var(--text-primary)]">
                {event}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function MiniTimeline({
  source,
  view,
}: { source: ResolvedSource; view: ResolvedSource["views"][number] }) {
  const date = view.date ?? source.properties.find((p) => p.type === "date")?.name ?? "";
  const spans = source.rows
    .map((row) => {
      const parts = (row.values[date] ?? "")
        .split(/\s*->\s*/)
        .map((part) => Number(/^([+-]\d+)d/.exec(part)?.[1]));
      if (Number.isNaN(parts[0])) return null;
      return {
        title: seedTitle(row.title),
        from: parts[0]!,
        to: Number.isNaN(parts[1]) || parts[1] === undefined ? parts[0]! + 3 : parts[1],
      };
    })
    .filter((s): s is { title: string; from: number; to: number } => !!s)
    .slice(0, 4);
  const min = Math.min(...spans.map((s) => s.from), -7);
  const max = Math.max(...spans.map((s) => s.to), 30);
  const pct = (n: number) => ((n - min) / (max - min)) * 100;
  return (
    <div className="relative flex flex-col gap-1.5 pt-1">
      <span
        className="absolute bottom-0 top-0 w-px bg-[var(--accent)] opacity-60"
        style={{ left: `${pct(0)}%` }}
      />
      {spans.map((s) => (
        <div key={s.title} className="relative h-[18px]">
          <span
            className="absolute flex h-full items-center truncate rounded-[4px] bg-[var(--bg-primary)] px-1.5 text-[10.5px] font-medium shadow-[var(--shadow-card)]"
            style={{ left: `${pct(s.from)}%`, width: `${Math.max(pct(s.to) - pct(s.from), 18)}%` }}
          >
            {s.title}
          </span>
        </div>
      ))}
    </div>
  );
}

function MiniGallery({
  source,
  view,
}: { source: ResolvedSource; view: ResolvedSource["views"][number] }) {
  const [name] = visibleNames(source, view, 1);
  return (
    <div className="grid grid-cols-3 gap-2">
      {source.rows.slice(0, 3).map((row) => (
        <div
          key={row.title}
          className="flex min-w-0 flex-col overflow-hidden rounded-[4px] shadow-[var(--shadow-card)]"
        >
          <div className="flex h-9 items-center justify-center bg-[var(--bg-hover)] text-[16px] text-[var(--emoji-ink)]">
            {row.icon ?? ""}
          </div>
          <div className="flex flex-col gap-1 bg-[var(--bg-primary)] p-1.5">
            <span className="truncate text-[10.5px] font-medium">{seedTitle(row.title)}</span>
            {name ? <MiniCell cell={cellFor(source, name, row)} /> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function MiniChart({
  source,
  view,
}: { source: ResolvedSource; view: ResolvedSource["views"][number] }) {
  const x = source.properties.find((p) => p.name === view.chart?.x);
  const options = x?.options ?? [];
  const totals = options.map((o) => ({
    ...o,
    n: source.rows
      .filter((r) => r.values[x!.name] === o.name)
      .reduce((sum, r) => sum + (Number(r.values[view.chart?.of ?? ""]) || 1), 0),
  }));
  const sum = totals.reduce((s, t) => s + t.n, 0) || 1;
  let at = 0;
  const stops = totals
    .filter((t) => t.n > 0)
    .map((t) => {
      const from = at;
      at += (t.n / sum) * 360;
      return `var(--color-text-${t.color === "default" ? "gray" : t.color}) ${from}deg ${at}deg`;
    })
    .join(", ");
  return (
    <div className="flex items-center gap-4">
      <span
        className="relative h-[72px] w-[72px] shrink-0 rounded-full"
        style={{ background: `conic-gradient(${stops || "var(--bg-active) 0deg 360deg"})` }}
      >
        <span className="absolute inset-[16px] rounded-full bg-[var(--bg-primary)]" />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        {totals
          .filter((t) => t.n > 0)
          .slice(0, 4)
          .map((t) => (
            <span
              key={t.name}
              className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-[var(--text-secondary)]"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  background: `var(--color-text-${t.color === "default" ? "gray" : t.color})`,
                }}
              />
              <span className="truncate">{t.name}</span>
            </span>
          ))}
      </div>
    </div>
  );
}

export const DatabaseThumbnail = memo(function DatabaseThumbnail({
  template,
}: { template: DatabaseTemplate }) {
  const resolved = useMemo(() => resolveDatabaseTemplate(template), [template]);
  const [source] = resolved.sources;
  const view = source.views[0];
  if (!view) return null;
  const body =
    view.layout === "board" ? (
      <MiniBoard source={source} view={view} />
    ) : view.layout === "calendar" ? (
      <MiniCalendar source={source} view={view} />
    ) : view.layout === "timeline" ? (
      <MiniTimeline source={source} view={view} />
    ) : view.layout === "gallery" ? (
      <MiniGallery source={source} view={view} />
    ) : view.layout === "chart" ? (
      <MiniChart source={source} view={view} />
    ) : (
      <MiniTable source={source} view={view} />
    );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold">
        <span className="text-[13px] leading-none text-[var(--emoji-ink)]">
          {source.emoji ?? template.emoji}
        </span>
        <span className="truncate">{source.title}</span>
      </div>
      <div className="flex gap-1 overflow-hidden">
        {source.views.slice(0, 3).map((v, i) => (
          <span
            key={v.name}
            className={cn(
              "flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-medium",
              i === 0
                ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-tertiary)]",
            )}
          >
            {v.icon ? <Icon name={v.icon} glyph="solid" size={10} className="shrink-0" /> : null}
            <span>{v.name}</span>
          </span>
        ))}
      </div>
      {body}
    </div>
  );
});

const inlineText = (content: unknown): string =>
  Array.isArray(content)
    ? content
        .map((part) =>
          part && typeof part === "object" && "text" in part
            ? String((part as { text: unknown }).text)
            : "",
        )
        .join("")
    : "";

function flatten(blocks: TemplateBlock[], out: TemplateBlock[] = []): TemplateBlock[] {
  for (const block of blocks) {
    if (block.type === "columnList") {
      for (const column of block.children ?? []) flatten((column.children ?? []).slice(0, 2), out);
      continue;
    }
    out.push(block);
  }
  return out;
}

function MiniBlock({ block }: { block: TemplateBlock }) {
  const text = inlineText(block.content);
  switch (block.type) {
    case "heading":
      return <div className="truncate pt-1 text-[12px] font-semibold leading-[16px]">{text}</div>;
    case "callout": {
      const color = String(block.props?.color ?? "gray");
      return (
        <div
          className="flex items-center gap-1.5 rounded-[4px] px-1.5 py-1"
          style={{ background: bgColorVar(color) }}
        >
          <span className="text-[10px]" style={{ color: calloutIconVar(color) }}>
            {String(block.props?.icon ?? "")}
          </span>
          <span className="truncate text-[10.5px]">{text}</span>
        </div>
      );
    }
    case "checkListItem":
      return (
        <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-secondary)]">
          <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] ring-1 ring-[var(--text-tertiary)]" />
          <span className="truncate">{text}</span>
        </div>
      );
    case "bulletListItem":
    case "numberedListItem":
    case "toggleListItem":
      return (
        <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-secondary)]">
          <span className="text-[var(--text-tertiary)]">
            {block.type === "toggleListItem" ? "▸" : "•"}
          </span>
          <span className="truncate">{text}</span>
        </div>
      );
    case "divider":
      return <div className="my-0.5 h-px bg-[var(--border)]" />;
    case "childDatabase":
      return (
        <div className="grid grid-cols-3 gap-1 rounded-[4px] p-1 ring-1 ring-[var(--border)]">
          {Array.from({ length: 6 }, (_, i) => (
            <span
              key={i}
              className="h-1.5 rounded-full bg-[var(--bg-active)]"
              style={{ width: `${55 + ((i * 17) % 40)}%` }}
            />
          ))}
        </div>
      );
    default:
      return text ? (
        <div className="truncate text-[10.5px] text-[var(--text-secondary)]">{text}</div>
      ) : null;
  }
}

export const PageThumbnail = memo(function PageThumbnail({
  template,
}: { template: BuiltInTemplate }) {
  const blocks = useMemo(() => flatten(template.blocks).slice(0, 9), [template]);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1.5 pb-0.5 text-[14px] font-semibold">
        <span className="leading-none text-[var(--emoji-ink)]">{template.emoji}</span>
        <span className="truncate">{template.title}</span>
      </div>
      {blocks.map((block, i) => (
        <MiniBlock key={i} block={block} />
      ))}
    </div>
  );
});

export function TemplateCard({
  title,
  emoji,
  description,
  tint,
  badge,
  busy,
  onPick,
  menu,
  children,
}: {
  title: string;
  emoji?: React.ReactNode;
  description?: string;
  tint?: string;
  badge?: string;
  busy?: boolean;
  onPick: () => void;
  /** Right-click actions, for example Preview and Use template. */
  menu?: MenuInput[];
  children: React.ReactNode;
}) {
  return (
    <EntriesContextMenu entries={menu ?? []}>
      <button
        type="button"
        onClick={onPick}
        disabled={busy}
        className={cn(
          "group relative flex min-w-0 flex-col overflow-hidden rounded-[8px] text-left shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow disabled:pointer-events-none disabled:opacity-60",
          "hover:shadow-[inset_0_0_0_1px_var(--border-strong),var(--shadow-card-hover)] focus-visible:shadow-[var(--shadow-focus)] data-[state=open]:shadow-[inset_0_0_0_1px_var(--border-strong),var(--shadow-card-hover)]",
        )}
      >
        <div
          className="relative h-[150px] shrink-0 overflow-hidden"
          style={{ background: tint ? bgColorVar(tint) : "var(--bg-secondary)" }}
          aria-hidden
        >
          <div className="absolute bottom-0 left-5 right-0 top-5 overflow-hidden rounded-tl-[6px] bg-[var(--bg-primary)] px-3.5 pt-3 shadow-[inset_0_0_0_1px_var(--border),var(--shadow-card)] transition-transform duration-200 ease-[var(--ease-out)] group-hover:-translate-y-1 motion-reduce:transition-none">
            {children}
          </div>
        </div>
        <div className="flex min-h-[72px] flex-col gap-0.5 border-t border-[var(--border)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold leading-[20px]">
            {emoji ? (
              <span className="shrink-0 leading-none text-[var(--emoji-ink)]">{emoji}</span>
            ) : null}
            <span className="truncate">{title}</span>
            {busy ? <Loader2 size={14} className="easel-spin shrink-0" aria-hidden /> : null}
            {badge ? (
              <span className="ml-auto shrink-0 rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[11px] font-medium leading-[18px] text-[var(--text-secondary)]">
                {badge}
              </span>
            ) : null}
          </div>
          {description ? (
            <p className="line-clamp-2 text-[13px] leading-[18px] font-normal text-[var(--text-secondary)] [text-wrap:pretty]">
              {description}
            </p>
          ) : null}
        </div>
      </button>
    </EntriesContextMenu>
  );
}
