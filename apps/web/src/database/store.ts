"use client";

import type { Room, RoomDelta } from "@/collab/room";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { newId } from "@/lib/ids";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type BoardMove, type CardDrop, applyBoardMove, planBoardMove, undoOf } from "./board-move";
import { activeFilter } from "./filters";
import { type LiveChange, applyDelta, createCoalescer } from "./live-delta";
import {
  type Placement,
  draftRow,
  findRow,
  hasRow,
  placeNewRow,
  removeNewRow,
  settleNewRow,
} from "./new-row";
import { peekDatabaseSeed, spendDatabaseSeed } from "./seed";
import { sortRows } from "./sorts";
import { sourceById, sourceDatabase, sourcesOf } from "./sources";
import type {
  AggregationId,
  DatabaseDTO,
  DateWindow,
  FilterGroup,
  GroupResult,
  GroupSpec,
  QueryResult,
  RowDTO,
  SortSpec,
  ViewDTO,
  ViewOptions,
} from "./types";
import { chunkBulk, flattenCells } from "./views/table/paste";

export type QueryState = {
  filter: FilterGroup | null;
  sorts: SortSpec[];
  groupBy: GroupSpec | null;
  subGroupBy: GroupSpec | null;
  search: string;
  limit: number;
};

export type ViewWindow = DateWindow & { viewId: string };

export type ViewPatch = Partial<Omit<ViewDTO, "options" | "id">> & { options?: ViewOptions };

/**
 * A view that only exists inside another view's settings (a dashboard widget). Its
 * container is already loaded, and changes to it go to `onChange` instead of the API.
 */
export type VirtualView = {
  container: DatabaseDTO;
  members?: Member[];
  onChange: (patch: ViewPatch) => void;
  onRefresh?: () => Promise<unknown>;
};

export type DatabaseDataOptions = {
  ownerBlockId?: string | null;
  initialViewId?: string;
  readOnly?: boolean;
  queryRows?: boolean;
  onError?: (message: string) => void;
  virtual?: VirtualView;
  /** The database's shared room: committed changes from collaborators arrive through it. */
  room?: Room<any>;
  /** Called after a collaborator's change was applied, with the cells it touched. */
  onLiveChange?: (changes: LiveChange[], actor: RoomDelta["actor"], delta: RoomDelta) => void;
  /**
   * Suggesting mode (docs/suggestions.md): while `active()` is true, writes go here instead of
   * to the database, as suggestions an editor accepts later.
   */
  suggest?: SuggestWrites;
};

export type SuggestWrites = {
  active: () => boolean;
  /** One row's changed values. */
  values: (pageId: string, values: Record<string, unknown>) => Promise<void>;
  /** A new row with these values. */
  create: (values: Record<string, unknown>) => Promise<void>;
};

const UNQUERIED_LAYOUTS = new Set(["dashboard"]);

export type ValuePatches = Map<string, Record<string, unknown>>;
export type EditLog = { seq: number; last: Map<string, number> };
export type Edit = { seq: number; keys: string[]; previous: ValuePatches };
export type MoveLog = { active: number; seq: number };
export type ReloadMark = { busy: boolean; seq: number };

type Member = { id: string; name: string; avatarUrl: string | null };

export const NO_ACCESS_MESSAGE = "You do not have access to this database";

const QUERY_DEBOUNCE_MS = 220;
const VIEW_SAVE_DEBOUNCE_MS = 350;
const QUIET_RELOAD_MS = 900;
const DRAFT_GRACE_MS = 5000;
const ERROR_REPEAT_MS = 4000;
const WINDOWED_LAYOUTS = new Set(["calendar", "timeline"]);
const WINDOW_LIMIT = 1000;
const NO_ROWS: RowDTO[] = [];
const NO_GROUPS: GroupResult[] = [];
const NO_AGGREGATIONS: Record<string, unknown> = {};

const queryKeyOf = (group: GroupSpec | null | undefined) =>
  group ? { ...group, collapsed: undefined } : null;

const CACHE_LIMIT = 40;
const PREFETCH_LIMIT = 8;
const PREFETCH_DELAY_MS = 600;

/** What a view's result looks like: a cached result can stand in for a view of the same shape. */
export const resultShapeOf = (
  view: Pick<ViewDTO, "layout" | "databaseId" | "group" | "subGroup">,
) =>
  JSON.stringify([view.layout, view.databaseId, queryKeyOf(view.group), queryKeyOf(view.subGroup)]);

type CachedResult = { shape: string; result: QueryResult | null };

/*
 * The last result each view showed, and each database's schema, kept for the session so a
 * view switch or a revisit paints at once and then revalidates, as Notion does.
 */
const resultCache = new Map<string, CachedResult>();
const schemaCache = new Map<string, DatabaseDTO>();

function remember<T>(cache: Map<string, T>, key: string, value: T) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
}

function patchCachedRows(pageId: string, values: Record<string, unknown>) {
  for (const [key, entry] of resultCache)
    if (entry.result)
      resultCache.set(key, {
        ...entry,
        result: mapRows(entry.result, pageId, (r) => ({
          ...r,
          values: { ...r.values, ...values },
        })),
      });
}

export function cachedResultFor(view: ViewDTO | null | undefined): QueryResult | null | undefined {
  if (!view) return undefined;
  const hit = resultCache.get(view.id);
  return hit && hit.shape === resultShapeOf(view) ? hit.result : undefined;
}

const patchRow = (row: RowDTO, id: string, next: (row: RowDTO) => RowDTO) =>
  row.id === id ? next(row) : row;

function mapRows(result: QueryResult, id: string, next: (row: RowDTO) => RowDTO): QueryResult {
  return {
    ...result,
    rows: result.rows.map((r) => patchRow(r, id, next)),
    groups: result.groups?.map((g) => ({
      ...g,
      rows: g.rows?.map((r) => patchRow(r, id, next)),
    })),
  };
}

const mergeRows = (existing: RowDTO[], incoming: RowDTO[]) => {
  const seen = new Set(existing.map((r) => r.id));
  return [...existing, ...incoming.filter((r) => !seen.has(r.id))];
};

const statusOf = (e: unknown) => (e as { status?: number } | null)?.status ?? 0;
const isAccessError = (e: unknown) => [401, 403, 404].includes(statusOf(e));
const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;
const editKey = (pageId: string, propertyId: string) => `${pageId}:${propertyId}`;

export function snapshotValues(result: QueryResult | null, patches: ValuePatches): ValuePatches {
  const previous: ValuePatches = new Map();
  const scan = (rows: RowDTO[] | undefined) => {
    for (const row of rows ?? []) {
      const values = patches.get(row.id);
      if (!values || previous.has(row.id)) continue;
      previous.set(
        row.id,
        Object.fromEntries(Object.keys(values).map((key) => [key, row.values[key]])),
      );
    }
  };
  scan(result?.rows);
  for (const group of result?.groups ?? []) scan(group.rows);
  return previous;
}

export function restoreValues(result: QueryResult, patches: ValuePatches): QueryResult {
  const fix = (rows: RowDTO[] | undefined) =>
    rows?.map((r) => {
      const values = patches.get(r.id);
      return values ? { ...r, values: { ...r.values, ...values } } : r;
    });
  return {
    ...result,
    rows: fix(result.rows)!,
    groups: result.groups?.map((g) => ({ ...g, rows: fix(g.rows) })),
  };
}

export function beginEdit(log: EditLog, result: QueryResult | null, patches: ValuePatches): Edit {
  const seq = ++log.seq;
  const keys: string[] = [];
  for (const [pageId, values] of patches)
    for (const propertyId of Object.keys(values)) {
      const key = editKey(pageId, propertyId);
      log.last.set(key, seq);
      keys.push(key);
    }
  return { seq, keys, previous: snapshotValues(result, patches) };
}

export function rollbackOf(log: EditLog, edit: Edit): ValuePatches {
  const restore: ValuePatches = new Map();
  for (const [pageId, values] of edit.previous) {
    const owned = Object.entries(values).filter(
      ([propertyId]) => log.last.get(editKey(pageId, propertyId)) === edit.seq,
    );
    if (owned.length) restore.set(pageId, Object.fromEntries(owned));
  }
  return restore;
}

export function finishEdit(log: EditLog, edit: Edit) {
  for (const key of edit.keys) if (log.last.get(key) === edit.seq) log.last.delete(key);
}

export const markReload = (log: MoveLog): ReloadMark => ({ busy: log.active > 0, seq: log.seq });

export const reloadIsStale = (log: MoveLog, mark: ReloadMark): boolean =>
  mark.busy || log.active > 0 || log.seq !== mark.seq;

function initialState(
  databaseId: string,
  options: DatabaseDataOptions,
  seed: DatabaseDTO | null = null,
) {
  const schemaKey = `${databaseId}:${options.ownerBlockId ?? ""}`;
  const container = options.virtual?.container ?? schemaCache.get(schemaKey) ?? seed ?? null;
  const known = (id: string | undefined) => !!id && !!container?.views.some((v) => v.id === id);
  const viewId = known(options.initialViewId)
    ? options.initialViewId
    : options.virtual
      ? options.initialViewId
      : (container?.views.find((v) => v.isDefault)?.id ?? container?.views[0]?.id);
  const view = container?.views.find((v) => v.id === viewId) ?? container?.views[0] ?? null;
  const cached =
    options.virtual || options.queryRows === false || !view ? undefined : cachedResultFor(view);
  return {
    schemaKey,
    container,
    viewId: viewId ?? options.initialViewId,
    result: cached ?? null,
    resultViewId: cached !== undefined && view ? view.id : null,
  };
}

/**
 * The workspace's members as last fetched, so the next database or row page draws its people
 * at once instead of after its own request (which still goes out, and replaces this). Switching
 * workspace reloads the app, so this never crosses workspaces.
 */
let lastMembers: Member[] | null = null;

export function useDatabaseData(databaseId: string, options: DatabaseDataOptions = {}) {
  const virtual = options.virtual;
  // A server-rendered schema for this page, if any: starting from it lets the first rows
  // request go out with the first render instead of after a schema fetch.
  const [seed] = useState(() =>
    virtual || options.ownerBlockId ? null : peekDatabaseSeed(databaseId),
  );
  const [initial] = useState(() => initialState(databaseId, options, seed));
  // Only a seed that actually became the schema stands in for the first schema fetch.
  const seededFor = useRef(seed && initial.container === seed ? seed.pageId : undefined);
  const [container, setDatabase] = useState<DatabaseDTO | null>(initial.container);
  const [viewId, setViewIdState] = useState<string | undefined>(initial.viewId);
  const [result, setResult] = useState<QueryResult | null>(initial.result);
  const [resultViewId, setResultViewId] = useState<string | null>(initial.resultViewId);
  const [loading, setLoading] = useState(!initial.resultViewId);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<{ message: string; access: boolean } | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [localState, setLocalState] = useState<Partial<QueryState>>({});
  const [dateWindow, setDateWindowState] = useState<ViewWindow | null>(null);
  const [members, setMembers] = useState<Member[]>(() => lastMembers ?? []);
  const requestId = useRef(0);
  const generation = useRef(0);
  const resultRef = useRef<QueryResult | null>(null);
  resultRef.current = result;
  const resultQuery = useRef<Record<string, unknown> | null>(null);
  const pendingView = useRef<{ viewId: string; patch: Record<string, unknown> } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewSaveDenied = useRef(false);
  const inflightEdits = useRef(new Map<string, number>());
  /** Rows added here that the server is still making, by id. */
  const creating = useRef(new Map<string, Promise<boolean>>());
  /** Stand-ins for rows being added, so a reload that doesn't have them yet keeps them. */
  const drafts = useRef(new Map<string, { row: RowDTO; viewId: string; placement: Placement }>());
  const edits = useRef<EditLog>({ seq: 0, last: new Map() });
  const moves = useRef<MoveLog>({ active: 0, seq: 0 });
  const moveOwner = useRef(new Map<string, number>());
  const moveQueue = useRef<Promise<void>>(Promise.resolve());
  const reloadSoon = useRef<() => void>(() => {});
  const quietTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadMoreBusy = useRef(false);
  const lastError = useRef({ message: "", at: 0 });
  const previousViewId = useRef<string | undefined>(undefined);
  const resultOwner = useRef(initial.resultViewId);
  resultOwner.current = resultViewId;
  const prefetched = useRef(new Set<string>());

  const view = useMemo(
    () => container?.views.find((v) => v.id === viewId) ?? container?.views[0] ?? null,
    [container, viewId],
  );
  const sourceId = view?.databaseId ?? databaseId;
  const database = useMemo(
    () => (container ? sourceDatabase(container, sourceId) : null),
    [container, sourceId],
  );
  const source = useMemo(() => sourceById(container, sourceId), [container, sourceId]);
  const sourceAccessible = source ? source.accessible : true;

  const live = useRef({
    container,
    database,
    view,
    viewId,
    localState,
    dateWindow,
    readOnly: !!options.readOnly,
    queryRows: options.queryRows !== false,
    onError: options.onError,
    virtual,
    onLiveChange: options.onLiveChange,
    suggest: options.suggest,
  });
  live.current = {
    container,
    database,
    view,
    viewId,
    localState,
    dateWindow,
    readOnly: !!options.readOnly,
    queryRows: options.queryRows !== false,
    onError: options.onError,
    virtual,
    onLiveChange: options.onLiveChange,
    suggest: options.suggest,
  };

  useEffect(() => {
    if (virtual) setDatabase(virtual.container);
  }, [virtual?.container]);

  const reportError = useCallback((message: string) => {
    const now = Date.now();
    const last = lastError.current;
    if (last.message === message && now - last.at < ERROR_REPEAT_MS) return;
    lastError.current = { message, at: now };
    live.current.onError?.(message);
  }, []);

  const loadSchema = useCallback(async () => {
    const hosted = live.current.virtual;
    if (hosted) {
      await hosted.onRefresh?.();
      return live.current.virtual?.container ?? hosted.container;
    }
    const res = await apiGet<DatabaseDTO>(
      `/api/databases/${databaseId}${options.ownerBlockId ? `?ownerBlockId=${options.ownerBlockId}` : ""}`,
    );
    setDatabase(res);
    setViewIdState(
      (current) =>
        (current && res.views.some((v) => v.id === current) ? current : undefined) ??
        res.views.find((v) => v.isDefault)?.id ??
        res.views[0]?.id,
    );
    return res;
  }, [databaseId, options.ownerBlockId]);

  const loadSchemaSafely = useCallback(
    () =>
      loadSchema().then(
        () => setFailure(null),
        (e) =>
          setFailure(
            isAccessError(e)
              ? { message: NO_ACCESS_MESSAGE, access: true }
              : { message: messageOf(e, "This database could not be loaded"), access: false },
          ),
      ),
    [loadSchema],
  );

  const flushViewSave = useCallback(async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const pending = pendingView.current;
    if (!pending) return;
    pendingView.current = null;
    try {
      await apiPatch(`/api/views/${pending.viewId}`, pending.patch);
    } catch (e) {
      if (statusOf(e) === 401 || statusOf(e) === 403) {
        viewSaveDenied.current = true;
        return;
      }
      reportError("Changes to this view could not be saved");
      loadSchema().catch(() => {});
    }
  }, [loadSchema, reportError]);

  const queryBody = useCallback((targetView: ViewDTO, overrides: Partial<QueryState> = {}) => {
    const { localState, dateWindow } = live.current;
    const windowed = WINDOWED_LAYOUTS.has(targetView.layout);
    const activeWindow = windowed && dateWindow?.viewId === targetView.id ? dateWindow : null;
    const filter = overrides.filter ?? localState.filter ?? targetView.filter ?? undefined;
    return {
      viewId: targetView.id,
      filter,
      sorts: overrides.sorts ?? localState.sorts ?? targetView.sorts,
      groupBy: overrides.groupBy ?? localState.groupBy ?? targetView.group ?? undefined,
      subGroupBy: overrides.subGroupBy ?? localState.subGroupBy ?? targetView.subGroup ?? undefined,
      search: overrides.search ?? localState.search ?? "",
      limit:
        overrides.limit ??
        localState.limit ??
        (activeWindow ? WINDOW_LIMIT : (targetView.options.loadLimit ?? 50)),
      includeAggregations: true,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      dateWindow: activeWindow
        ? {
            propertyId: activeWindow.propertyId,
            endPropertyId: activeWindow.endPropertyId,
            from: activeWindow.from,
            to: activeWindow.to,
          }
        : undefined,
    };
  }, []);

  /** A fresh result, still showing rows added here that it was read too early to have. */
  const withDrafts = (res: QueryResult, viewId: string): QueryResult => {
    let out = res;
    for (const [id, draft] of drafts.current) {
      if (draft.viewId !== viewId || hasRow(out, id)) continue;
      const at = { ...draft.placement, index: undefined, bySortIndex: true };
      out = placeNewRow(out, draft.row, at)?.result ?? out;
    }
    return out;
  };

  const loadRows = useCallback(
    async (
      targetView: ViewDTO | null,
      overrides: Partial<QueryState> = {},
      mode: "replace" | "quiet" = "replace",
    ) => {
      if (!targetView || !live.current.queryRows) return;
      const { dateWindow, container: schema } = live.current;
      const target = sourceById(schema, targetView.databaseId);
      if ((target && !target.accessible) || UNQUERIED_LAYOUTS.has(targetView.layout)) {
        ++requestId.current;
        resultQuery.current = null;
        setResult(null);
        setResultViewId(targetView.id);
        setQueryError(null);
        setLoading(false);
        return;
      }
      if (WINDOWED_LAYOUTS.has(targetView.layout) && dateWindow?.viewId !== targetView.id) return;
      const id = ++requestId.current;
      if (mode === "replace") {
        generation.current += 1;
        setLoading(true);
      }
      await flushViewSave();
      try {
        const body = queryBody(targetView, overrides);
        const mark = markReload(moves.current);
        const res = await apiPost<QueryResult>(
          `/api/databases/${targetView.databaseId}/query`,
          body,
        );
        if (id !== requestId.current) return;
        if (mode === "quiet" && reloadIsStale(moves.current, mark)) {
          reloadSoon.current();
          return;
        }
        const current = live.current.view;
        if (current && current.id !== targetView.id) return;
        resultQuery.current = body;
        setResult(withDrafts(res, targetView.id));
        setResultViewId(targetView.id);
        setFailure(null);
        setQueryError(null);
        setLoadMoreError(null);
      } catch (e) {
        if (id !== requestId.current || mode !== "replace") return;
        if (isAccessError(e) && targetView.databaseId === databaseId)
          setFailure({ message: NO_ACCESS_MESSAGE, access: true });
        else if (isAccessError(e)) setQueryError("You do not have access to this data source");
        else setQueryError(messageOf(e, "This view could not be loaded"));
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [databaseId, queryBody, flushViewSave],
  );

  useEffect(() => {
    if (live.current.virtual) return;
    if (seed) spendDatabaseSeed(seed);
    if (!seed || seededFor.current !== databaseId) {
      seededFor.current = undefined;
      void loadSchemaSafely();
    }
    apiGet<{ users: Member[] }>("/api/members")
      .then((r) => {
        lastMembers = r.users;
        setMembers(r.users);
      })
      .catch(() => {});
  }, [loadSchemaSafely]);

  const querySignature = JSON.stringify([
    view?.id,
    activeFilter(view?.filter),
    view?.sorts,
    queryKeyOf(view?.group),
    queryKeyOf(view?.subGroup),
    view?.options.loadLimit,
    view?.options.aggregations,
    view?.layout,
    view?.databaseId,
    sourceAccessible,
    localState,
    dateWindow,
  ]);

  useEffect(() => {
    if (!view) return;
    const switched = previousViewId.current !== view.id;
    previousViewId.current = view.id;
    if (switched && quietTimer.current) {
      clearTimeout(quietTimer.current);
      quietTimer.current = null;
    }
    // A view that is already showing its (cached) rows revalidates without dimming them.
    const warm = switched && resultOwner.current === view.id;
    const timer = setTimeout(
      () => void loadRows(view, {}, warm ? "quiet" : "replace"),
      switched ? 0 : QUERY_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [querySignature]);

  useEffect(() => {
    if (!virtual && container) remember(schemaCache, initial.schemaKey, container);
  }, [container]);

  useEffect(() => {
    if (virtual || !resultViewId) return;
    const owner = live.current.container?.views.find((v) => v.id === resultViewId);
    if (owner) remember(resultCache, owner.id, { shape: resultShapeOf(owner), result });
  }, [result, resultViewId]);

  const prefetchView = useCallback(
    async (id: string) => {
      const { container: schema, virtual: hosted, queryRows } = live.current;
      const target = schema?.views.find((v) => v.id === id);
      if (!target || hosted || !queryRows || prefetched.current.has(id)) return;
      if (cachedResultFor(target) !== undefined || WINDOWED_LAYOUTS.has(target.layout)) return;
      if (
        UNQUERIED_LAYOUTS.has(target.layout) ||
        sourceById(schema, target.databaseId)?.accessible === false
      )
        return;
      prefetched.current.add(id);
      try {
        const res = await apiPost<QueryResult>(
          `/api/databases/${target.databaseId}/query`,
          queryBody(target, {}),
        );
        const latest = live.current.container?.views.find((v) => v.id === id);
        if (latest && cachedResultFor(latest) === undefined)
          remember(resultCache, id, { shape: resultShapeOf(latest), result: res });
      } catch {
        prefetched.current.delete(id);
      }
    },
    [queryBody],
  );

  // Once the first view has painted, quietly warm its siblings so switching tabs is instant.
  const warmed = !!container && !!resultViewId;
  useEffect(() => {
    if (!warmed || virtual) return;
    const timer = setTimeout(() => {
      const siblings = (live.current.container?.views ?? [])
        .filter((v) => v.id !== live.current.view?.id)
        .slice(0, PREFETCH_LIMIT);
      siblings.reduce<Promise<void>>(
        (chain, v) => chain.then(() => prefetchView(v.id)),
        Promise.resolve(),
      );
    }, PREFETCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [warmed, prefetchView]);

  // Drawing another view (a board, a calendar) is a big render: it runs as a transition, so the
  // input that asked for it is answered at once (ViewTabs lights the tab) and the view on screen
  // stays until the next one is ready, as it does while a view's rows load.
  const setViewId = useCallback((id: string | undefined) => {
    const target = id ? live.current.container?.views.find((v) => v.id === id) : undefined;
    const cached = live.current.virtual ? undefined : cachedResultFor(target);
    const hit =
      target && cached !== undefined && resultOwner.current !== target.id
        ? { viewId: target.id, result: cached }
        : null;
    if (hit) ++requestId.current;
    startTransition(() => {
      if (hit) {
        setResult(hit.result);
        setResultViewId(hit.viewId);
        setQueryError(null);
        setLoading(false);
      }
      setViewIdState(id);
    });
  }, []);

  const refresh = useCallback(async () => {
    await flushViewSave();
    try {
      const schema = await loadSchema();
      const target =
        schema.views.find((v) => v.id === live.current.viewId) ?? schema.views[0] ?? null;
      await loadRows(target);
    } catch (e) {
      reportError(messageOf(e, "This database could not be refreshed"));
    }
  }, [flushViewSave, loadSchema, loadRows, reportError]);

  const retry = useCallback(async () => {
    if (!live.current.database) {
      setFailure(null);
      await loadSchemaSafely();
      return;
    }
    setQueryError(null);
    setLoadMoreError(null);
    await loadRows(live.current.view);
  }, [loadSchemaSafely, loadRows]);

  const updateView = useCallback(
    async (patch: ViewPatch, targetId?: string) => {
      const current = targetId
        ? live.current.container?.views.find((v) => v.id === targetId)
        : live.current.view;
      if (!current) return;
      if (live.current.virtual) {
        if (!live.current.readOnly) live.current.virtual.onChange(patch);
        return;
      }
      if (pendingView.current && pendingView.current.viewId !== current.id) void flushViewSave();
      setDatabase((db) =>
        db
          ? {
              ...db,
              views: db.views.map((v) =>
                v.id === current.id
                  ? {
                      ...v,
                      ...patch,
                      options: patch.options ? { ...v.options, ...patch.options } : v.options,
                    }
                  : v,
              ),
            }
          : db,
      );
      if (live.current.readOnly || viewSaveDenied.current) return;
      const queued = pendingView.current?.viewId === current.id ? pendingView.current.patch : {};
      pendingView.current = {
        viewId: current.id,
        patch: {
          ...queued,
          ...patch,
          ...(patch.options
            ? { options: { ...((queued as any).options ?? {}), ...patch.options } }
            : {}),
        },
      };
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void flushViewSave(), VIEW_SAVE_DEBOUNCE_MS);
    },
    [flushViewSave],
  );

  useEffect(
    () => () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        const pending = pendingView.current;
        pendingView.current = null;
        if (pending) apiPatch(`/api/views/${pending.viewId}`, pending.patch).catch(() => {});
      }
      if (quietTimer.current) clearTimeout(quietTimer.current);
    },
    [],
  );

  const scheduleQuietReload = useCallback(() => {
    if (quietTimer.current) clearTimeout(quietTimer.current);
    quietTimer.current = setTimeout(() => {
      quietTimer.current = null;
      const { view: current, localState } = live.current;
      if (!current) return;
      const latest = resultRef.current;
      const loaded = latest?.groups
        ? Math.max(0, ...latest.groups.map((g) => g.rows?.length ?? 0))
        : (latest?.rows.length ?? 0);
      const base = localState.limit ?? current.options.loadLimit ?? 50;
      void loadRows(current, { limit: Math.min(10000, Math.max(base, loaded)) }, "quiet");
    }, QUIET_RELOAD_MS);
  }, [loadRows]);
  reloadSoon.current = scheduleQuietReload;

  // Committed changes from collaborators. The server publishes them after they are written,
  // so they are applied here in place; only what cannot be placed with certainty (schema, a
  // grouped view, a search, a mass change) falls back to one coalesced quiet reload.
  const liveSync = useRef<ReturnType<typeof createCoalescer> | null>(null);
  liveSync.current ??= createCoalescer(() => {
    void loadSchema()
      .catch(() => null)
      .then(() => {
        const current = live.current.view;
        const latest = resultRef.current;
        if (!current) return;
        const loaded = latest?.groups
          ? Math.max(0, ...latest.groups.map((g) => g.rows?.length ?? 0))
          : (latest?.rows.length ?? 0);
        const base = live.current.localState.limit ?? current.options.loadLimit ?? 50;
        return loadRows(current, { limit: Math.min(10000, Math.max(base, loaded)) }, "quiet");
      });
  }, 250);

  const onRoomData = options.room?.onData;
  useEffect(() => {
    if (!onRoomData || live.current.virtual) return;
    return onRoomData((delta) => {
      const { view: current, database: source, localState } = live.current;
      const structural =
        delta.kind === "schema" || delta.kind === "views" || delta.kind === "resync";
      const latest = resultRef.current;
      if (structural || !current || !source || !latest || current.databaseId !== delta.scope) {
        if (structural) liveSync.current?.request();
        return;
      }
      if (moves.current.active > 0) {
        scheduleQuietReload();
        return;
      }
      const aggregations = current.options.aggregations;
      const outcome = applyDelta(latest, delta, {
        properties: new Map(source.properties.map((p) => [p.id, p])),
        filter: localState.filter ?? current.filter ?? null,
        sorts: localState.sorts ?? current.sorts,
        groupPropertyId: (localState.groupBy ?? current.group)?.propertyId ?? null,
        search: localState.search ?? "",
        protectedCells: new Set(edits.current.last.keys()),
        aggregates: (aggregations as Record<string, AggregationId> | undefined) ?? null,
        userId: null,
      });
      if (outcome.result !== latest) {
        resultRef.current = outcome.result;
        setResult(outcome.result);
      }
      if (outcome.changes.length) live.current.onLiveChange?.(outcome.changes, delta.actor, delta);
      if (outcome.reload) scheduleQuietReload();
    });
  }, [onRoomData, scheduleQuietReload, loadSchema, loadRows]);

  // A client that joins an empty room loaded before its socket was registered: look once more.
  const joined = useRef(false);
  const roomConnected = !!options.room?.connected;
  useEffect(() => {
    if (!roomConnected || joined.current) return;
    joined.current = true;
    if (resultRef.current && options.room && options.room.peers.length === 0) scheduleQuietReload();
  }, [roomConnected]);

  const rollback = useCallback((edit: Edit) => {
    const restore = rollbackOf(edits.current, edit);
    if (restore.size) setResult((prev) => (prev ? restoreValues(prev, restore) : prev));
  }, []);

  const updateValues = useCallback(
    async (pageId: string, values: Record<string, unknown>) => {
      const suggest = live.current.suggest;
      if (suggest?.active()) {
        try {
          await suggest.values(pageId, values);
        } catch (e) {
          reportError(messageOf(e, "That suggestion could not be saved"));
          throw e;
        }
        return;
      }
      const edit = beginEdit(edits.current, resultRef.current, new Map([[pageId, values]]));
      patchCachedRows(pageId, values);
      setResult((prev) =>
        prev ? mapRows(prev, pageId, (r) => ({ ...r, values: { ...r.values, ...values } })) : prev,
      );
      inflightEdits.current.set(pageId, (inflightEdits.current.get(pageId) ?? 0) + 1);
      try {
        // A row still being made gets its first edits (its title) once it exists. If it
        // couldn't be made it is gone from the view already, and said so.
        const pending = creating.current.get(pageId);
        if (pending && !(await pending)) return;
        const res = await apiPatch<{ row: RowDTO | null }>(`/api/rows/${pageId}/values`, {
          values,
        });
        const remaining = (inflightEdits.current.get(pageId) ?? 1) - 1;
        if (res.row && remaining === 0)
          setResult((prev) =>
            prev ? mapRows(prev, pageId, (r) => ({ ...r, ...res.row! })) : prev,
          );
        const { database, view } = live.current;
        const titleIsReferenced = !!database?.properties.some((p) =>
          ["relation", "rollup", "formula"].includes(p.type),
        );
        const affectsQuery = Object.keys(values).some((propertyId) => {
          const property = database?.properties.find((p) => p.id === propertyId);
          return (
            !!view &&
            (view.group?.propertyId === propertyId ||
              view.sorts.some((s) => s.property === propertyId) ||
              JSON.stringify(view.filter ?? {}).includes(propertyId) ||
              (view.options.aggregations && propertyId in view.options.aggregations) ||
              property?.type === "relation" ||
              (property?.type === "title" && titleIsReferenced))
          );
        });
        if (affectsQuery) scheduleQuietReload();
      } catch (e) {
        rollback(edit);
        reportError(messageOf(e, "That change could not be saved"));
        scheduleQuietReload();
        throw e;
      } finally {
        const left = (inflightEdits.current.get(pageId) ?? 1) - 1;
        if (left <= 0) inflightEdits.current.delete(pageId);
        else inflightEdits.current.set(pageId, left);
        finishEdit(edits.current, edit);
      }
    },
    [scheduleQuietReload, rollback, reportError],
  );

  const updateValue = useCallback(
    (pageId: string, propertyId: string, value: unknown): Promise<void> =>
      updateValues(pageId, { [propertyId]: value }).catch(() => {}),
    [updateValues],
  );

  const rollbackMove = useCallback((edit: Edit, undo: BoardMove | null) => {
    const restore = rollbackOf(edits.current, edit);
    const owned = !!undo && moveOwner.current.get(undo.rowId) === edit.seq;
    setResult((prev) => {
      if (!prev) return prev;
      if (owned && undo)
        return applyBoardMove(prev, { ...undo, values: restore.get(undo.rowId) ?? null });
      return restore.size ? restoreValues(prev, restore) : prev;
    });
  }, []);

  const moveCard = useCallback(
    (drop: CardDrop): Promise<void> => {
      const { database, view, localState, readOnly, suggest } = live.current;
      const current = resultRef.current;
      const property = database?.properties.find((p) => p.id === view?.group?.propertyId);
      if (readOnly || !database || !view || !property || !current?.groups) return Promise.resolve();
      const sorts = localState.sorts ?? view.sorts;
      const move = planBoardMove(current.groups, property, drop, { sorted: sorts.length > 0 });
      if (!move) return Promise.resolve();
      // A card dragged to another column while suggesting suggests its new value; the card
      // stays where it is until someone accepts.
      if (suggest?.active())
        return move.values
          ? suggest
              .values(move.rowId, move.values)
              .catch((e) => reportError(messageOf(e, "That suggestion could not be saved")))
          : Promise.resolve();
      const properties = new Map(database.properties.map((p) => [p.id, p]));
      const settle = sorts.length
        ? (rows: RowDTO[]) => sortRows(rows, sorts, properties)
        : undefined;
      const patches: ValuePatches = move.values ? new Map([[move.rowId, move.values]]) : new Map();
      const edit = beginEdit(edits.current, current, patches);
      const undo = undoOf(current, move);
      moveOwner.current.set(move.rowId, edit.seq);
      moves.current.active += 1;
      moves.current.seq += 1;
      setResult((prev) => (prev ? applyBoardMove(prev, move, settle) : prev));

      const send = async () => {
        try {
          const pending = creating.current.get(move.rowId);
          if (pending && !(await pending)) return;
          const patched = move.values
            ? await apiPatch<{ row: RowDTO | null }>(`/api/rows/${move.rowId}/values`, {
                values: move.values,
              })
            : null;
          const reordered = move.reorder
            ? await apiPost<{ sortIndex: number }>("/api/rows/reorder", {
                databaseId: database.pageId,
                pageId: move.rowId,
                beforeId: move.beforeId,
                afterId: move.afterId,
                groupKey: move.toKey,
                viewId: view.id,
              })
            : null;
          const settled =
            moveOwner.current.get(move.rowId) === edit.seq &&
            !inflightEdits.current.get(move.rowId);
          if (settled)
            setResult((prev) =>
              prev
                ? mapRows(prev, move.rowId, (r) => ({
                    ...r,
                    ...patched?.row,
                    sortIndex: reordered?.sortIndex ?? r.sortIndex,
                  }))
                : prev,
            );
        } catch (e) {
          rollbackMove(edit, undo);
          reportError(messageOf(e, "Couldn't move the card"));
        } finally {
          moves.current.active -= 1;
          moves.current.seq += 1;
          if (moveOwner.current.get(move.rowId) === edit.seq) moveOwner.current.delete(move.rowId);
          finishEdit(edits.current, edit);
          scheduleQuietReload();
        }
      };
      const queued = moveQueue.current.then(send);
      moveQueue.current = queued;
      return queued;
    },
    [scheduleQuietReload, rollbackMove, reportError],
  );

  const writeCells = useCallback(
    async (
      updates: { pageId: string; values: Record<string, unknown> }[],
      creates: Record<string, unknown>[] = [],
    ): Promise<{ created: RowDTO[] }> => {
      if (!updates.length && !creates.length) return { created: [] };
      const suggest = live.current.suggest;
      if (suggest?.active()) {
        for (const u of updates) await suggest.values(u.pageId, u.values);
        for (const values of creates) await suggest.create(values);
        return { created: [] };
      }
      const patches: ValuePatches = new Map(updates.map((u) => [u.pageId, u.values]));
      const patchAll = (list: RowDTO[] | undefined, next: Map<string, Partial<RowDTO>>) =>
        list?.map((r) => {
          const p = next.get(r.id);
          return p ? { ...r, ...p } : r;
        });
      const apply = (next: Map<string, Partial<RowDTO>>) =>
        setResult((prev) =>
          prev
            ? {
                ...prev,
                rows: patchAll(prev.rows, next)!,
                groups: prev.groups?.map((g) => ({ ...g, rows: patchAll(g.rows, next) })),
              }
            : prev,
        );
      const current = resultRef.current;
      const optimistic = new Map<string, Partial<RowDTO>>();
      for (const row of current?.groups
        ? current.groups.flatMap((g) => g.rows ?? [])
        : (current?.rows ?? [])) {
        const values = patches.get(row.id);
        if (values) optimistic.set(row.id, { values: { ...row.values, ...values } });
      }
      const edit = beginEdit(edits.current, current, patches);
      apply(optimistic);
      for (const id of patches.keys())
        inflightEdits.current.set(id, (inflightEdits.current.get(id) ?? 0) + 1);
      const created: RowDTO[] = [];
      const touched = new Set(updates.flatMap((u) => Object.keys(u.values)));
      for (const values of creates) for (const key of Object.keys(values)) touched.add(key);
      try {
        const target = live.current.database?.pageId ?? databaseId;
        const waits = updates.flatMap((u) => {
          const pending = creating.current.get(u.pageId);
          return pending ? [pending.then((ok) => (ok ? null : u.pageId))] : [];
        });
        const gone = new Set((await Promise.all(waits)).filter((id) => id !== null));
        const ready = gone.size ? updates.filter((u) => !gone.has(u.pageId)) : updates;
        for (const chunk of chunkBulk(flattenCells(ready), creates)) {
          const res = await apiPost<{ rows: RowDTO[]; created: string[] }>(
            `/api/databases/${target}/rows/bulk`,
            chunk,
          );
          const fresh = new Set(res.created);
          const server = new Map<string, Partial<RowDTO>>();
          for (const row of res.rows) {
            edit.previous.delete(row.id);
            if (fresh.has(row.id)) created.push(row);
            else if ((inflightEdits.current.get(row.id) ?? 1) <= 1) server.set(row.id, row);
          }
          if (server.size) apply(server);
        }
      } catch (e) {
        rollback(edit);
        scheduleQuietReload();
        throw e;
      } finally {
        for (const id of patches.keys()) {
          const left = (inflightEdits.current.get(id) ?? 1) - 1;
          if (left <= 0) inflightEdits.current.delete(id);
          else inflightEdits.current.set(id, left);
        }
        finishEdit(edits.current, edit);
      }
      const { database, view, localState } = live.current;
      const createsOptions = [...updates.map((u) => u.values), ...creates].some((values) =>
        Object.values(values).some((v) =>
          Array.isArray(v)
            ? v.some((x) => typeof x === "string" && x.startsWith("new:"))
            : typeof v === "string" && v.startsWith("new:"),
        ),
      );
      if (createsOptions) loadSchema().catch(() => {});
      const latest = resultRef.current;
      const sorted = !!(view?.sorts.length || localState.sorts?.length);
      if (created.length && latest && !latest.groups && !sorted && !latest.nextCursor)
        setResult({
          ...latest,
          rows: [...latest.rows, ...created],
          total: latest.total + created.length,
        });
      else if (created.length && view) {
        const loaded = latest?.groups
          ? Math.max(0, ...latest.groups.map((g) => g.rows?.length ?? 0))
          : (latest?.rows.length ?? 0);
        void loadRows(view, { limit: Math.min(10000, loaded + created.length) }, "quiet");
      }
      const affectsQuery = [...touched].some((propertyId) => {
        const property = database?.properties.find((p) => p.id === propertyId);
        return (
          !!view &&
          (view.group?.propertyId === propertyId ||
            view.sorts.some((s) => s.property === propertyId) ||
            JSON.stringify(view.filter ?? {}).includes(propertyId) ||
            (view.options.aggregations && propertyId in view.options.aggregations) ||
            property?.type === "relation")
        );
      });
      if (affectsQuery && !created.length) scheduleQuietReload();
      return { created };
    },
    [databaseId, loadRows, loadSchema, scheduleQuietReload, rollback],
  );

  /** Where a new row goes in the view on screen, or null when the server should place it. */
  const placementNow = (index?: number): Placement | null => {
    const { database, view, localState } = live.current;
    if (!database || !view) return null;
    const properties = new Map(database.properties.map((p) => [p.id, p]));
    const groupBy = localState.groupBy !== undefined ? localState.groupBy : view.group;
    return {
      sorts: localState.sorts ?? view.sorts,
      properties,
      groupProperty: groupBy ? (properties.get(groupBy.propertyId) ?? null) : null,
      index,
    };
  };

  const createRow = useCallback(
    async (
      values: Record<string, unknown> = {},
      index?: number,
      templateId?: string,
    ): Promise<RowDTO | null> => {
      const target = live.current.database?.pageId ?? databaseId;
      const suggest = live.current.suggest;
      if (suggest?.active()) {
        try {
          await suggest.create(values);
        } catch (e) {
          reportError(messageOf(e, "That suggestion could not be saved"));
        }
        return null;
      }
      const { view, localState, database } = live.current;
      const grouped = !!resultRef.current?.groups;
      const sorted = !!(view?.sorts.length || localState.sorts?.length);

      // Drawn at once, before the server has it: the id is made here, so the row can be typed
      // into straight away, and edits to it wait for it to exist (`whenCreated`).
      const id = newId();
      const at = templateId ? null : placementNow(index);
      const draft = at && database ? draftRow(id, values, database.properties, null) : null;
      const current = resultRef.current;
      const placed = draft && current && view ? placeNewRow(current, draft, at!) : null;
      let settle: (ok: boolean) => void = () => {};
      if (placed && draft && view) {
        resultRef.current = placed.result;
        setResult(placed.result);
        const drawn = findRow(placed.result, id) ?? draft;
        drafts.current.set(id, { row: drawn, viewId: view.id, placement: at! });
        creating.current.set(
          id,
          new Promise<boolean>((resolve) => {
            settle = resolve;
          }),
        );
      }

      const request = apiPost<{ row: RowDTO }>(`/api/databases/${target}/rows`, {
        id,
        values,
        index,
        templateId,
      });

      const land = async (): Promise<RowDTO | null> => {
        let created: { row: RowDTO };
        try {
          created = await request;
        } catch (e) {
          if (placed) {
            drafts.current.delete(id);
            setResult((prev) => (prev ? removeNewRow(prev, id) : prev));
          }
          reportError(messageOf(e, "The row could not be created"));
          return null;
        }
        const row = created.row;
        if (placed && draft) {
          // Kept a moment longer: a reload that left before the row existed may land after it.
          drafts.current.set(id, { ...drafts.current.get(id)!, row });
          setTimeout(() => drafts.current.delete(id), DRAFT_GRACE_MS);
          const latest = resultRef.current;
          if (latest && hasRow(latest, id)) {
            setResult((prev) => (prev ? settleNewRow(prev, draft, row) : prev));
          } else if (latest) {
            // A reload swapped the result while this was on its way: place the real row now.
            const again = placeNewRow(latest, row, at!);
            if (again) setResult(again.result);
            else scheduleQuietReload();
          }
          // The server knows the groups' counts and footers; the row itself is already drawn.
          if (grouped || sorted) scheduleQuietReload();
          return row;
        }
        const latest = resultRef.current;
        // A quiet reload or a live update can bring the new row in before this request returns;
        // adding it again would show it twice (and break React's keys).
        if (latest?.rows.some((r) => r.id === row.id)) return row;
        if (latest && !latest.groups && !sorted) {
          const rows = [...latest.rows];
          const pos = index === undefined ? rows.length : Math.min(index, rows.length);
          if (index === undefined && latest.nextCursor) {
            setResult({ ...latest, total: latest.total + 1 });
          } else {
            rows.splice(pos, 0, row);
            setResult({ ...latest, rows, total: latest.total + 1 });
          }
        } else if (view) {
          await loadRows(view, {}, "quiet");
        }
        return row;
      };

      const landed = land().then((row) => {
        creating.current.delete(id);
        settle(!!row);
        return row;
      });
      if (!placed || !draft) return landed;
      return placed.shown ? draft : landed;
    },
    [databaseId, loadRows, reportError, scheduleQuietReload],
  );

  /** Resolves once a row added here exists on the server (false if it couldn't be made). */
  const whenCreated = useCallback(
    (pageId: string): Promise<boolean> => creating.current.get(pageId) ?? Promise.resolve(true),
    [],
  );
  const isCreating = useCallback((pageId: string) => creating.current.has(pageId), []);

  const fetchPage = useCallback(
    async (extra: Record<string, unknown>, merge: (res: QueryResult) => void): Promise<boolean> => {
      const target = live.current.view;
      const base = resultQuery.current;
      if (!target || !base || loadMoreBusy.current) return true;
      loadMoreBusy.current = true;
      const startedAt = generation.current;
      setLoadingMore(true);
      setLoadMoreError(null);
      try {
        const res = await apiPost<QueryResult>(`/api/databases/${target.databaseId}/query`, {
          ...base,
          limit: queryBody(target).limit,
          ...extra,
        });
        if (startedAt === generation.current && live.current.view?.id === target.id) merge(res);
        return true;
      } catch (e) {
        if (startedAt !== generation.current) return true;
        setLoadMoreError(messageOf(e, "More rows could not be loaded"));
        return false;
      } finally {
        loadMoreBusy.current = false;
        setLoadingMore(false);
      }
    },
    [databaseId, queryBody],
  );

  const loadMore = useCallback(async () => {
    const current = resultRef.current;
    if (!current?.nextCursor || current.groups) return true;
    const cursor = current.nextCursor;
    return fetchPage({ cursor }, (res) =>
      setResult((prev) =>
        prev && !prev.groups && prev.nextCursor === cursor
          ? {
              ...prev,
              rows: mergeRows(prev.rows, res.rows),
              nextCursor: res.nextCursor ?? null,
              total: res.total,
              aggregations: prev.aggregations,
            }
          : prev,
      ),
    );
  }, [fetchPage]);

  const loadMoreGroup = useCallback(
    async (groupKey: string) => {
      const group = resultRef.current?.groups?.find((g) => g.key === groupKey);
      if (!group?.nextCursor) return true;
      const cursor = group.nextCursor;
      return fetchPage({ groupKey, cursor }, (res) => {
        const incoming = res.groups?.[0];
        setResult((prev) => {
          if (!prev?.groups) return prev;
          const groups = prev.groups.map((g) =>
            g.key === groupKey && g.nextCursor === cursor
              ? {
                  ...g,
                  rows: mergeRows(g.rows ?? [], incoming?.rows ?? []),
                  nextCursor: incoming?.nextCursor ?? null,
                  subGroups: incoming?.subGroups ?? g.subGroups,
                }
              : g,
          );
          return { ...prev, groups, rows: groups.flatMap((g) => g.rows ?? []) };
        });
      });
    },
    [fetchPage],
  );

  const setDateWindow = useCallback((next: ViewWindow | null) => {
    setDateWindowState((prev) =>
      prev && next && JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
    );
  }, []);

  const reloadRows = useCallback(() => loadRows(live.current.view, {}, "quiet"), [loadRows]);

  /**
   * Shows values that another API is writing (Mail's conversation actions) without writing
   * them here; the next reload brings the server's own values.
   */
  const patchRowsLocally = useCallback(
    (updates: { pageId: string; values: Record<string, unknown> }[]) => {
      if (!updates.length) return;
      const patches = new Map(updates.map((u) => [u.pageId, u.values]));
      for (const [pageId, values] of patches) patchCachedRows(pageId, values);
      setResult((prev) => (prev ? restoreValues(prev, patches) : prev));
    },
    [],
  );

  const sources = useMemo(() => sourcesOf(container), [container]);

  return {
    database,
    container,
    sources,
    source,
    sourceAccessible,
    view,
    viewId: view?.id,
    setViewId,
    prefetchView,
    result,
    resultViewId,
    rows: result?.rows ?? NO_ROWS,
    groups: result?.groups ?? null,
    hiddenGroups: result?.hiddenGroups ?? NO_GROUPS,
    aggregations: result?.aggregations ?? NO_AGGREGATIONS,
    total: result?.total ?? 0,
    hasMore: !!result?.nextCursor,
    loading,
    loadingMore,
    error: failure?.message ?? null,
    accessDenied: !!failure?.access,
    queryError,
    loadMoreError,
    members: virtual?.members ?? members,
    refresh,
    retry,
    updateView,
    updateValue,
    updateValues,
    moveCard,
    writeCells,
    createRow,
    whenCreated,
    isCreating,
    loadMore,
    loadMoreGroup,
    setDateWindow,
    localState,
    setLocalState,
    reloadRows,
    patchRowsLocally,
  };
}

export type DatabaseStore = ReturnType<typeof useDatabaseData>;
export type { GroupResult };
