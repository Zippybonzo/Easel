"use client";

import { layoutIcons, propertyIcons } from "@/database/ui/layout-meta";
import { cn } from "@/lib/cn";
import type { DatabasePreview, PreviewCell, PreviewProperty } from "@/server/db/queries/preview";
import { Chip } from "../chip";
import { Icon } from "../icon";
import { PageIcon, type PageIconValue } from "../page-icon";

export function PreviewValue({ cell }: { cell: PreviewCell | null | undefined }) {
  if (!cell) return null;
  if (cell.type === "checkbox")
    return (
      <span
        role="img"
        aria-label={cell.checked ? "Checked" : "Unchecked"}
        className={cn(
          "text-[13px] leading-none",
          cell.checked ? "text-[var(--accent)]" : "text-[var(--text-tertiary)]",
        )}
      >
        {cell.checked ? "☑" : "☐"}
      </span>
    );
  if (cell.type === "chips")
    return (
      <span className="flex min-w-0 items-center gap-1 overflow-hidden">
        {cell.chips.map((chip, i) => (
          <Chip
            key={`${chip.name}-${i}`}
            size="sm"
            color={chip.color}
            variant={cell.status ? "status" : "tag"}
            className="shrink-0"
          >
            {chip.name}
          </Chip>
        ))}
      </span>
    );
  return <span className="block truncate">{cell.text}</span>;
}

const headerIcon = (type: string) => propertyIcons[type] ?? propertyIcons.text!;

export function DatabasePreviewTable({ database }: { database: DatabasePreview }) {
  const { view, columns, rows, total, titleName } = database;
  return (
    <div className="mt-4">
      {view ? (
        <div className="flex items-center border-b border-[var(--border)]">
          <span className="-mb-px flex min-w-0 items-center gap-1.5 border-b-2 border-[var(--text-primary)] pb-1.5 text-[12px] font-medium">
            <Icon
              name={layoutIcons[view.layout] ?? layoutIcons.table}
              size={13}
              className="shrink-0"
            />
            <span className="truncate">{view.name}</span>
          </span>
        </div>
      ) : null}
      <div className="easel-scroll -mx-1 overflow-x-auto px-1">
        <table className="min-w-full border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-[var(--border)] text-[11px] text-[var(--text-tertiary)]">
              <th scope="col" className="h-[28px] min-w-[140px] pr-2 text-left font-normal">
                <span className="flex min-w-0 items-center gap-1">
                  <Icon name={propertyIcons.title!} size={12} className="shrink-0" />
                  <span className="truncate">{titleName}</span>
                </span>
              </th>
              {columns.map((column) => (
                <th
                  key={column.id}
                  scope="col"
                  className="h-[28px] whitespace-nowrap border-l border-[var(--border)] px-1.5 text-left font-normal"
                >
                  <span className="flex min-w-0 items-center gap-1">
                    <Icon name={headerIcon(column.type)} size={12} className="shrink-0" />
                    <span className="truncate">{column.name}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-[var(--border)]">
                <td className="h-[28px] pr-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {row.icon ? <PageIcon icon={row.icon as PageIconValue} size={13} /> : null}
                    <span
                      className={cn(
                        "truncate font-medium",
                        !row.title && "font-normal text-[var(--text-tertiary)]",
                      )}
                    >
                      {row.title || "Untitled"}
                    </span>
                  </span>
                </td>
                {columns.map((column) => (
                  <td
                    key={column.id}
                    className="h-[28px] max-w-[180px] whitespace-nowrap border-l border-[var(--border)] px-1.5"
                  >
                    <PreviewValue cell={row.cells[column.id]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-[var(--text-tertiary)]">
        {rows.length ? (total === 1 ? "1 row" : `${total.toLocaleString()} rows`) : "No rows yet"}
      </p>
    </div>
  );
}

export function RowProperties({ properties }: { properties: PreviewProperty[] }) {
  if (!properties.length) return null;
  return (
    <div className="mt-3 flex flex-col gap-0.5 border-b border-[var(--border)] pb-3">
      {properties.map((property) => (
        <div key={property.id} className="flex min-h-[24px] items-center gap-2 text-[12px]">
          <span className="flex w-[104px] shrink-0 items-center gap-1.5 text-[var(--text-tertiary)]">
            <Icon name={headerIcon(property.type)} size={12} className="shrink-0" />
            <span className="truncate">{property.name}</span>
          </span>
          <span className="min-w-0 flex-1">
            <PreviewValue cell={property.value} />
          </span>
        </div>
      ))}
    </div>
  );
}
