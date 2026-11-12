"use client";

import { apiGet } from "@/lib/fetcher";
import { ExternalLink } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { RevealOnReady } from "@/ui/reveal";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useBaseRoom } from "../collab";
import type { BaseBundle, RecordDTO, ViewConfig } from "../types";
import { ROW_HEIGHTS } from "../types";
import { basePost } from "./api";
import { BaseProvider, useBase } from "./context";
import { Grid, type RowSelection, emptySelection } from "./grid/grid";
import { visibleFields } from "./grid/layout";
import { UndoStack, recordActions } from "./mutations";
import { RecordPanel } from "./record-panel";
import { type QuerySpec, RecordWindow } from "./records";
import { GridSkeleton } from "./skeletons";
import { Toolbar } from "./toolbar";

export type EmbedOverrides = Pick<ViewConfig, "filter" | "sorts" | "hidden" | "rowHeight">;

/**
 * A view of a base table shown inside a page. Filters, sorts and hidden fields changed here
 * belong to the block (`overrides`), never to the view in the base.
 */
export function EmbeddedBaseView(props: {
  baseId: string;
  tableId: string;
  viewId: string;
  overrides: EmbedOverrides;
  onOverrides?: (o: EmbedOverrides) => void;
}) {
  const [bundle, setBundle] = useState<BaseBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    apiGet<BaseBundle>(`/api/bases/${props.baseId}`)
      .then((b) => live && setBundle(b))
      .catch((e: Error) => live && setError(e.message || "This base could not be loaded"));
    return () => {
      live = false;
    };
  }, [props.baseId]);
  if (error)
    return (
      <div
        role="alert"
        className="rounded-[8px] bg-[var(--bg-hover)] px-3 py-3 text-[14px] text-[var(--text-secondary)]"
      >
        {error}
      </div>
    );
  return (
    <RevealOnReady
      ready={!!bundle}
      skeleton={
        <div className="h-[420px]">
          <GridSkeleton rows={10} />
        </div>
      }
    >
      {bundle ? (
        <BaseProvider initial={bundle}>
          <Inner {...props} />
        </BaseProvider>
      ) : (
        <div className="h-[420px]" />
      )}
    </RevealOnReady>
  );
}

function Inner({
  baseId,
  tableId,
  viewId,
  overrides,
  onOverrides,
}: Parameters<typeof EmbeddedBaseView>[0]) {
  const { bundle, fieldsOf, table: tableOf, viewsOf, canEdit, dataVersion } = useBase();
  const { toast } = useToast();
  const room = useBaseRoom(null);
  const undo = useRef(new UndoStack()).current;
  const table = tableOf(tableId);
  const view = viewsOf(tableId).find((v) => v.id === viewId) ?? viewsOf(tableId)[0];
  const [local, setLocal] = useState<EmbedOverrides>(overrides);
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<RowSelection>(emptySelection);
  const [openRecord, setOpenRecord] = useState<number | null>(null);
  const editingRef = useRef<{ recordId: number; fieldId: string } | null>(null);
  const config: ViewConfig = useMemo(
    () => ({ ...(view?.config ?? {}), groupBy: null, ...local }),
    [view, local],
  );
  const allFields = fieldsOf(tableId);
  const fields = useMemo(() => visibleFields(allFields, table, config), [allFields, table, config]);
  const spec: QuerySpec = useMemo(
    () => ({ filter: config.filter ?? null, sorts: config.sorts ?? [], groupBy: null, search }),
    [config.filter, config.sorts, search],
  );
  const win = useMemo(
    () => new RecordWindow(baseId, tableId, spec),
    [baseId, tableId, JSON.stringify(spec), dataVersion],
  );
  useEffect(() => void win.load(0), [win]);
  useSyncExternalStore(win.subscribe, win.getVersion, win.getVersion);
  const actions = useMemo(
    () =>
      recordActions({
        baseId,
        tableId,
        win,
        undo,
        notify: (m, tone) => toast(m, { tone: tone === "error" ? "error" : "default" }),
        broadcast: () => {},
      }),
    [baseId, tableId, win, undo, toast],
  );
  if (!table || !view)
    return (
      <div className="rounded-[8px] bg-[var(--bg-hover)] px-3 py-3 text-[14px] text-[var(--text-secondary)]">
        The table or view this block showed was deleted.
      </div>
    );
  const onConfig = (patch: Partial<ViewConfig>) => {
    const next: EmbedOverrides = { ...local };
    for (const k of ["filter", "sorts", "hidden", "rowHeight"] as const)
      if (k in patch) (next as Record<string, unknown>)[k] = patch[k];
    setLocal(next);
    onOverrides?.(next);
  };
  return (
    <div className="overflow-hidden rounded-[12px] shadow-[0_0_0_1px_var(--border)]">
      <div className="flex h-10 items-center gap-2 border-b border-[var(--border)] px-3">
        <PageIcon icon={bundle.base.pageIcon as never} kind="base" size={16} />
        <Link
          href={`/${baseId}?at=t/${tableId}/v/${view.id}`}
          title="Open in the base"
          className="group flex min-w-0 items-center gap-1.5 rounded-[4px] text-[14px] font-medium"
        >
          <span className="min-w-0 truncate group-hover:underline">{bundle.base.name}</span>
          <span aria-hidden className="shrink-0 text-[var(--text-tertiary)]">
            /
          </span>
          <span className="min-w-0 truncate group-hover:underline">{table.name}</span>
          <ExternalLink size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
        </Link>
      </div>
      <Toolbar
        table={table}
        fields={allFields}
        config={{ ...config, colorRules: undefined, colorBySelect: undefined }}
        onConfig={onConfig}
        search={search}
        onSearch={setSearch}
        canEdit={canEdit}
        showGridTools={false}
        exportHref={`/api/bases/${baseId}/tables/${tableId}/export.csv?viewId=${view.id}`}
        onImport={null}
      />
      <div
        className="flex"
        style={{
          height: Math.min(
            520,
            34 * 2 +
              ROW_HEIGHTS[config.rowHeight ?? "short"] *
                Math.max(4, Math.min(12, (win.total ?? 8) + 1)),
          ),
        }}
      >
        <Grid
          tableId={tableId}
          viewId={view.id}
          table={table}
          fields={fields}
          allFields={allFields}
          config={config}
          onConfig={onConfig}
          win={win}
          actions={actions}
          selection={selection}
          onSelection={setSelection}
          onOpenRecord={setOpenRecord}
          onPressButton={async (record: RecordDTO, field) => {
            try {
              await basePost(
                `/api/bases/${baseId}/tables/${tableId}/records/${record.id}/button/${field.id}`,
              );
              toast(`Ran “${field.name}”`);
              await win.refetchLoaded();
            } catch (e) {
              toast((e as Error).message || `Could not run “${field.name}”`, { tone: "error" });
            }
          }}
          room={room}
          editingRef={editingRef}
        />
      </div>
      {openRecord !== null && typeof document !== "undefined"
        ? // The panel must live outside the host editor's DOM, or its inputs would edit the page.
          createPortal(
            <div className="fixed inset-y-0 right-0 z-40 flex shadow-[var(--shadow-popover)]">
              <BaseProvider initial={bundle}>
                <RecordPanel
                  key={openRecord}
                  tableId={tableId}
                  recordId={openRecord}
                  onClose={() => setOpenRecord(null)}
                  onWrite={async (id, cells) => {
                    await actions.setCells([{ id, cells }]);
                  }}
                  onDelete={async (record) => {
                    await actions.remove({ ids: [record.id] }, [record]);
                    setOpenRecord(null);
                    await win.reload();
                    toast("Deleted 1 record", {
                      action: { label: "Undo", onClick: () => void actions.undoLast() },
                    });
                  }}
                />
              </BaseProvider>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
