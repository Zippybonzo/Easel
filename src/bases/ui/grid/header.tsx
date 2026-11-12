"use client";

import { cn } from "@/lib/cn";
import { apiDelete } from "@/lib/fetcher";
import { useConfirm } from "@/ui/confirm";
import { Icon } from "@/ui/icon";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  EyeOff,
  Filter,
  Layers,
  Pencil,
  Plus,
  Trash2,
  X,
} from "@/ui/icons";
import { Checkbox } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useRef, useState } from "react";
import type { BaseField, ViewConfig } from "../../types";
import { useBase } from "../context";
import { FieldEditor } from "../field-editor";
import { FIELD_META } from "../meta";
import { ADD_COL_W, GUTTER, HEADER_H } from "./layout";

export type HeaderProps = {
  tableId: string;
  fields: BaseField[];
  widths: number[];
  lefts: number[];
  colStart: number;
  colEnd: number;
  totalWidth: number;
  config: ViewConfig;
  onConfig: (patch: Partial<ViewConfig>) => void;
  allSelected: boolean;
  someSelected: boolean;
  onSelectAll: (on: boolean) => void;
  activeCols: [number, number] | null;
  onSelectColumn: (col: number) => void;
};

export function GridHeader(props: HeaderProps) {
  const { fields, widths, lefts, colStart, colEnd, totalWidth, onConfig, config, tableId } = props;
  const { canManage, canEdit } = useBase();
  const [adding, setAdding] = useState(false);
  const [drag, setDrag] = useState<{ from: number; to: number; x: number } | null>(null);
  const [resize, setResize] = useState<{ col: number; width: number } | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);

  const startResize = (e: React.PointerEvent, col: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const start = widths[col]!;
    let width = start;
    const move = (ev: PointerEvent) => {
      width = Math.max(60, Math.min(1200, start + ev.clientX - startX));
      setResize({ col, width });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setResize(null);
      if (width !== start)
        onConfig({ widths: { ...(config.widths ?? {}), [fields[col]!.id]: Math.round(width) } });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const startDrag = (e: React.PointerEvent, col: number) => {
    if (col === 0 || e.button !== 0 || !canEdit) return;
    const startX = e.clientX;
    const host = headerRef.current?.closest("[data-grid-scroll]") as HTMLElement | null;
    let current: { from: number; to: number; x: number } | null = null;
    const move = (ev: PointerEvent) => {
      if (!current && Math.abs(ev.clientX - startX) < 5) return;
      const rect = host?.getBoundingClientRect();
      const x = ev.clientX - (rect?.left ?? 0) + (host?.scrollLeft ?? 0);
      let to = col;
      for (let i = 1; i < fields.length; i++) if (x > lefts[i]! + widths[i]! / 2) to = i;
      to = Math.max(1, x < lefts[1]! ? 1 : to);
      current = { from: col, to, x };
      setDrag(current);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      if (current && current.to !== current.from) {
        const ids = fields.map((f) => f.id);
        const [moved] = ids.splice(current.from, 1);
        ids.splice(current.to, 0, moved!);
        onConfig({ order: ids.slice(1) });
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const cell = (i: number) => {
    const field = fields[i]!;
    const width = resize?.col === i ? resize.width : widths[i]!;
    const sticky = i === 0;
    const active = props.activeCols && i >= props.activeCols[0] && i <= props.activeCols[1];
    return (
      <div
        key={field.id}
        role="columnheader"
        className={cn(
          "group/head absolute top-0 flex h-full items-center border-b border-r border-[var(--border)] bg-[var(--bg-primary)]",
          sticky && "z-[3] shrink-0",
          drag?.from === i && "opacity-40",
        )}
        style={sticky ? { left: GUTTER, width, position: "sticky" } : { left: lefts[i], width }}
        onPointerDown={(e) => startDrag(e, i)}
      >
        <HeaderMenu
          tableId={tableId}
          field={field}
          primary={i === 0}
          config={config}
          onConfig={onConfig}
          onSelectColumn={() => props.onSelectColumn(i)}
          canManage={canManage}
        />
        <div
          role="separator"
          aria-label={`Resize ${field.name}`}
          onPointerDown={(e) => startResize(e, i)}
          className={cn(
            "absolute -right-[4px] top-0 z-[4] h-full w-[8px] cursor-col-resize transition-opacity duration-[var(--dur-fade)]",
            resize?.col === i ? "opacity-100" : "opacity-0 hover:opacity-60",
          )}
        >
          <div className="mx-auto h-full w-[3px] rounded-full bg-[var(--accent)]" />
        </div>
      </div>
    );
  };

  const cells = [cell(0)];
  for (let i = Math.max(1, colStart); i < colEnd; i++) cells.push(cell(i));

  return (
    <div
      ref={headerRef}
      // A flex row, like the record rows: the gutter and the first column are in-flow and
      // sticky, so they stay put (and stay opaque) when the grid scrolls sideways. As an
      // absolutely positioned box the gutter scrolled away and let the columns show through.
      className="sticky top-0 z-[8] flex"
      style={{ height: HEADER_H, width: totalWidth }}
      role="row"
    >
      <div
        className="sticky left-0 z-[4] flex h-full shrink-0 items-center gap-2 border-b border-r border-[var(--border)] bg-[var(--bg-primary)] pl-3"
        style={{ width: GUTTER }}
      >
        <Tooltip label={props.allSelected ? "Deselect all" : "Select all"} side="right">
          <span className="flex">
            <Checkbox
              checked={props.allSelected}
              onCheckedChange={props.onSelectAll}
              className={cn(!props.allSelected && !props.someSelected && "opacity-60")}
            />
          </span>
        </Tooltip>
      </div>
      {cells}
      <div
        className="absolute top-0 h-full border-b border-[var(--border)]"
        style={{
          left: lefts[fields.length - 1]! + widths[fields.length - 1]!,
          width: Math.max(
            ADD_COL_W,
            totalWidth - (lefts[fields.length - 1]! + widths[fields.length - 1]!),
          ),
        }}
      >
        {canManage ? (
          <Popover open={adding} onOpenChange={setAdding}>
            <PopoverAnchor asChild>
              <button
                type="button"
                aria-label="Add a field"
                title="Add a field"
                aria-haspopup="dialog"
                aria-expanded={adding}
                onClick={() => setAdding(true)}
                className="easel-hover flex h-full items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] active:bg-[var(--bg-active)] aria-expanded:bg-[var(--bg-hover)] aria-expanded:text-[var(--text-secondary)]"
                style={{ width: ADD_COL_W }}
              >
                <Plus size={16} />
              </button>
            </PopoverAnchor>
            <PopoverContent className="p-0">
              <FieldEditor tableId={tableId} field={null} onDone={() => setAdding(false)} />
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
      {drag ? (
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 z-[9] h-[200vh] w-[2px] rounded-full bg-[var(--accent)]"
          style={{ left: lefts[drag.to]! + (drag.to > drag.from ? widths[drag.to]! : 0) - 1 }}
        />
      ) : null}
    </div>
  );
}

function HeaderMenu({
  tableId,
  field,
  primary,
  config,
  onConfig,
  onSelectColumn,
  canManage,
}: {
  tableId: string;
  field: BaseField;
  primary: boolean;
  config: ViewConfig;
  onConfig: (patch: Partial<ViewConfig>) => void;
  onSelectColumn: () => void;
  canManage: boolean;
}) {
  const { baseId, setSchema, bumpData } = useBase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const sortable = field.type !== "button";
  const meta = FIELD_META[field.type];
  const sort = config.sorts?.find((x) => x.fieldId === field.id);
  const remove = async () => {
    if (
      !(await confirm({
        title: `Delete “${field.name}”?`,
        description: "Its values are removed from every record in this table.",
        confirmLabel: "Delete field",
      }))
    )
      return;
    try {
      const res = await apiDelete<{ schema: never }>(`/api/bases/${baseId}/fields/${field.id}`);
      setSchema(res.schema);
      bumpData();
    } catch (e) {
      toast((e as Error).message || "Could not delete the field", { tone: "error" });
    }
  };
  return (
    <Popover open={editing} onOpenChange={setEditing}>
      <PopoverAnchor asChild>
        <div className="flex h-full min-w-0 flex-1 items-center">
          <Menu modal={false}>
            <MenuTrigger asChild>
              <button
                type="button"
                title={field.config.description || field.name}
                onClick={(e) => {
                  if (e.shiftKey) {
                    e.preventDefault();
                    onSelectColumn();
                  }
                }}
                className="easel-hover relative flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
              >
                <Icon name={meta.icon} size={14} className="shrink-0 text-[var(--text-tertiary)]" />
                {/* The label takes the whole cell: the chevron is laid over its far end on
                    hover (the text fades out under it) rather than reserving room that would
                    truncate names which fit. */}
                <span className="min-w-0 flex-1 truncate group-hover/head:[mask-image:linear-gradient(to_left,transparent_16px,black_34px)] group-focus-within/head:[mask-image:linear-gradient(to_left,transparent_16px,black_34px)] group-has-[[data-state=open]]/head:[mask-image:linear-gradient(to_left,transparent_16px,black_34px)] [@media(pointer:coarse)]:[mask-image:linear-gradient(to_left,transparent_16px,black_34px)]">
                  {field.name}
                </span>
                {sort ? (
                  <span
                    className="flex shrink-0 items-center text-[var(--accent)] group-hover/head:invisible group-focus-within/head:invisible group-has-[[data-state=open]]/head:invisible [@media(pointer:coarse)]:!visible [@media(pointer:coarse)]:mr-5"
                    title={`Sorted ${sort.dir === "asc" ? "ascending" : "descending"}`}
                  >
                    {sort.dir === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                  </span>
                ) : null}
                <ChevronDown
                  size={14}
                  aria-hidden
                  className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] opacity-0 transition-opacity group-hover/head:opacity-100 group-focus-within/head:opacity-100 [[data-state=open]>&]:opacity-100 [@media(pointer:coarse)]:opacity-100"
                />
              </button>
            </MenuTrigger>
            <MenuContent className="w-[230px]">
              {canManage ? (
                <MenuItem
                  icon={<Pencil size={15} />}
                  onSelect={() => setTimeout(() => setEditing(true), 0)}
                >
                  Edit field
                </MenuItem>
              ) : null}
              <MenuItem icon={<Icon name="view.table" size={15} />} onSelect={onSelectColumn}>
                Select column
              </MenuItem>
              {sortable ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    icon={<ArrowUp size={15} />}
                    onSelect={() => onConfig({ sorts: [{ fieldId: field.id, dir: "asc" }] })}
                  >
                    <span className="flex items-center justify-between">
                      Sort ascending {sort?.dir === "asc" ? <ActiveTick /> : null}
                    </span>
                  </MenuItem>
                  <MenuItem
                    icon={<ArrowDown size={15} />}
                    onSelect={() => onConfig({ sorts: [{ fieldId: field.id, dir: "desc" }] })}
                  >
                    <span className="flex items-center justify-between">
                      Sort descending {sort?.dir === "desc" ? <ActiveTick /> : null}
                    </span>
                  </MenuItem>
                  {sort ? (
                    <MenuItem
                      icon={<X size={15} />}
                      onSelect={() =>
                        onConfig({
                          sorts: (config.sorts ?? []).filter((x) => x.fieldId !== field.id),
                        })
                      }
                    >
                      Remove sort
                    </MenuItem>
                  ) : null}
                  <MenuItem
                    icon={<Filter size={15} />}
                    onSelect={() =>
                      onConfig({
                        filter: {
                          op: config.filter?.op ?? "and",
                          conditions: [
                            ...(config.filter?.conditions ?? []),
                            {
                              fieldId: field.id,
                              operator: defaultOperator(field),
                              value: undefined,
                            },
                          ],
                        },
                      })
                    }
                  >
                    Filter by this field
                  </MenuItem>
                  <MenuItem
                    icon={<Layers size={15} />}
                    onSelect={() => onConfig({ groupBy: { fieldId: field.id, dir: "asc" } })}
                  >
                    Group by this field
                  </MenuItem>
                </>
              ) : null}
              {!primary ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    icon={<EyeOff size={15} />}
                    onSelect={() => onConfig({ hidden: [...(config.hidden ?? []), field.id] })}
                  >
                    Hide field
                  </MenuItem>
                  {canManage ? (
                    <MenuItem
                      destructive
                      icon={<Trash2 size={15} />}
                      onSelect={() => void remove()}
                    >
                      Delete field
                    </MenuItem>
                  ) : null}
                </>
              ) : null}
            </MenuContent>
          </Menu>
        </div>
      </PopoverAnchor>
      <PopoverContent className="p-0">
        <FieldEditor tableId={tableId} field={field} onDone={() => setEditing(false)} />
      </PopoverContent>
    </Popover>
  );
}

const ActiveTick = () => (
  <Check size={14} aria-label="Active" className="ml-2 shrink-0 text-[var(--text-secondary)]" />
);

export function defaultOperator(field: BaseField): string {
  switch (field.type) {
    case "number":
    case "currency":
    case "percent":
    case "rating":
    case "autonumber":
    case "count":
      return "eq";
    case "checkbox":
      return "checked";
    case "single_select":
      return "is";
    case "multi_select":
    case "user":
      return "has_any_of";
    case "date":
    case "created_time":
    case "modified_time":
      return "is";
    case "attachment":
      return "is_not_empty";
    case "created_by":
    case "modified_by":
      return "is_any_of";
    default:
      return "contains";
  }
}
