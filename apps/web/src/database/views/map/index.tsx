"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ChevronDown, Loader2, MapPin, MapPinOff, Maximize, X } from "@/ui/icons";
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO } from "../../types";
import { useDatabase } from "../../ui/context";
import { RowContextMenu } from "../../ui/row-context-menu";
import { CardProperty, toolbarButtonClass } from "../shared";
import { type Cluster, type MapPoint, clusterPoints, pinColor } from "./cluster";
import {
  MAX_ZOOM,
  type Viewport,
  fitBounds,
  isValidCoordinate,
  toScreen,
  zoomAt,
} from "./mercator";
import { SlippyMap } from "./slippy-map";

export const PIN_CAP = 2000;
const SAVE_DEBOUNCE_MS = 700;
const CARD_WIDTH = 264;
const NONE = "__none";

type PlaceValue = { name: string; lat: number; lng: number; address?: string };

const isEmptyValue = (value: unknown) =>
  value == null || value === "" || (Array.isArray(value) && value.length === 0);

const placeOf = (row: RowDTO, propertyId: string): PlaceValue | null => {
  const value = row.values[propertyId] as PlaceValue | null | undefined;
  return value && isValidCoordinate(value.lat, value.lng) ? value : null;
};

export function MapView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, hasMore, loadingMore } = store;
  const loadFailed = !!store.loadMoreError;
  const { openRow, readOnly, updateValue } = useDatabase();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [center, setCenter] = useState<{ lat: number; lng: number; zoom: number } | null>(null);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [showUnlocated, setShowUnlocated] = useState(false);
  const fitted = useRef<string | null>(null);
  const interacted = useRef(false);
  // The pin a keyboard opened its card from, so closing the card puts focus back on it.
  const opener = useRef<HTMLElement | null>(null);
  const [cardFocus, setCardFocus] = useState(false);
  const [addingPlace, setAddingPlace] = useState(false);
  const { toast } = useToast();

  const placeProperties = useMemo(
    () => (database?.properties ?? []).filter((p) => p.type === "place"),
    [database],
  );
  const colorProperties = useMemo(
    () => (database?.properties ?? []).filter((p) => p.type === "select" || p.type === "status"),
    [database],
  );
  const placeProperty =
    placeProperties.find((p) => p.id === view?.options.placeProperty) ?? placeProperties[0];
  const colorProperty = colorProperties.find((p) => p.id === view?.options.colorProperty);

  const { points, unlocated, rowById } = useMemo(() => {
    const located: MapPoint[] = [];
    const missing: RowDTO[] = [];
    const byId = new Map<string, RowDTO>();
    for (const row of rows) {
      byId.set(row.id, row);
      const place = placeProperty ? placeOf(row, placeProperty.id) : null;
      if (!place) {
        missing.push(row);
        continue;
      }
      const optionId = colorProperty ? (row.values[colorProperty.id] as string | null) : null;
      const color = colorProperty?.options?.find((o) => o.id === optionId)?.color ?? null;
      located.push({ id: row.id, lat: place.lat, lng: place.lng, color });
    }
    return { points: located, unlocated: missing, rowById: byId };
  }, [rows, placeProperty, colorProperty]);

  const capped = points.length >= PIN_CAP;
  const visiblePoints = capped ? points.slice(0, PIN_CAP) : points;

  useEffect(() => {
    if (!hasMore || loadingMore || capped || loadFailed || !placeProperty) return;
    void store.loadMore();
  }, [hasMore, loadingMore, capped, loadFailed, placeProperty, rows.length]);

  const onResize = useCallback(
    (width: number, height: number) =>
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      ),
    [],
  );

  const fitKey = `${view?.id}:${placeProperty?.id}`;
  const settled = !hasMore || capped || loadFailed;

  useEffect(() => {
    if (!size.width || !size.height || interacted.current) return;
    const stage = `${fitKey}:${settled ? "done" : "partial"}`;
    if (fitted.current === stage || fitted.current === `${fitKey}:done`) return;
    const saved = view?.options.mapView;
    if (saved && isValidCoordinate(saved.lat, saved.lng)) {
      fitted.current = `${fitKey}:done`;
      setCenter({ lat: saved.lat, lng: saved.lng, zoom: saved.zoom });
      return;
    }
    const fit = fitBounds(visiblePoints, size.width, size.height);
    if (!fit) {
      setCenter((prev) => prev ?? { lat: 20, lng: 0, zoom: 2 });
      return;
    }
    fitted.current = stage;
    setCenter({ ...fit.center, zoom: fit.zoom });
  }, [size.width, size.height, visiblePoints.length, settled, fitKey]);

  useEffect(() => {
    if (!center || !interacted.current || readOnly) return;
    const timer = setTimeout(() => {
      store.updateView({
        options: {
          mapView: {
            lat: Math.round(center.lat * 1e5) / 1e5,
            lng: Math.round(center.lng * 1e5) / 1e5,
            zoom: center.zoom,
          },
        },
      });
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [center, readOnly]);

  const viewport: Viewport | null =
    center && size.width
      ? {
          center: { lat: center.lat, lng: center.lng },
          zoom: center.zoom,
          width: size.width,
          height: size.height,
        }
      : null;

  const setViewport = useCallback((next: Viewport) => {
    interacted.current = true;
    setCenter({ lat: next.center.lat, lng: next.center.lng, zoom: next.zoom });
  }, []);

  const clusters = useMemo(
    () => (viewport ? clusterPoints(visiblePoints, viewport.zoom) : []),
    [visiblePoints, viewport?.zoom],
  );

  const closeCard = useCallback(() => {
    setSelected(null);
    setCardFocus(false);
    const pin = opener.current;
    opener.current = null;
    if (pin?.isConnected && document.activeElement?.closest("[data-pin-card]")) pin.focus();
  }, []);

  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeCard();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, closeCard]);

  if (!database || !view) return null;

  // The obvious next step, taken in one click: make the Place property and map by it.
  const addPlaceProperty = async () => {
    setAddingPlace(true);
    try {
      const { property } = await apiPost<{ property: PropertyDTO }>(
        `/api/databases/${database.pageId}/properties`,
        { name: "Place", type: "place" },
      );
      await store.updateView({ options: { placeProperty: property.id } });
      await store.refresh();
    } catch (e) {
      toast((e as Error).message || "Couldn’t add a Place property", { tone: "error" });
      setAddingPlace(false);
    }
  };

  if (!placeProperty)
    return (
      <EmptyState
        compact
        icon={<MapPin size={16} />}
        title="Nothing to map yet"
        description={
          readOnly
            ? "Rows show up here as pins once this database has a Place property."
            : "Pins come from a Place property. Add one, then give each row a location."
        }
        action={
          readOnly ? undefined : (
            <Button
              size="sm"
              variant="outline"
              loading={addingPlace}
              onClick={() => void addPlaceProperty()}
            >
              <MapPin size={14} aria-hidden /> Add a Place property
            </Button>
          )
        }
      />
    );

  const fitAll = () => {
    if (!viewport || !visiblePoints.length) return;
    const fit = fitBounds(visiblePoints, viewport.width, viewport.height);
    if (fit) setViewport({ ...viewport, center: fit.center, zoom: fit.zoom });
  };

  const onClusterClick = (cluster: Cluster) => {
    if (!viewport) return;
    if (cluster.count === 1) {
      setSelected([cluster.points[0]!.id]);
      return;
    }
    opener.current = null;
    const target = fitBounds(cluster.points, viewport.width, viewport.height, {
      padding: 90,
      maxZoom: MAX_ZOOM,
    });
    if (target && target.zoom > viewport.zoom) {
      setViewport({ ...viewport, center: target.center, zoom: target.zoom });
    } else if (viewport.zoom < MAX_ZOOM) {
      const at = toScreen(viewport, cluster.lat, cluster.lng);
      setViewport(zoomAt(viewport, viewport.zoom + 1, at.x, at.y));
    } else {
      setSelected(cluster.points.map((p) => p.id));
    }
  };

  const openPin = (id: string, event: React.MouseEvent<HTMLButtonElement>) => {
    // detail is 0 for a click made with Enter or Space: that card takes focus.
    opener.current = event.detail === 0 ? event.currentTarget : null;
    setCardFocus(event.detail === 0);
    setSelected([id]);
  };

  const total = store.total;
  const selectedRows = (selected ?? [])
    .map((id) => rowById.get(id))
    .filter((r): r is RowDTO => !!r);
  const anchor =
    selectedRows.length && viewport
      ? (() => {
          const first = selectedRows[0]!;
          const place = placeOf(first, placeProperty.id);
          return place ? toScreen(viewport, place.lat, place.lng) : null;
        })()
      : null;

  const empty = !loadingMore && !hasMore && rows.length === 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-0.5">
        <PropertyPicker
          label="Location"
          value={placeProperty}
          options={placeProperties}
          disabled={readOnly || placeProperties.length < 2}
          onPick={(id) => {
            fitted.current = null;
            interacted.current = false;
            store.updateView({ options: { placeProperty: id ?? undefined, mapView: undefined } });
          }}
        />
        <PropertyPicker
          label="Colour by"
          value={colorProperty}
          options={colorProperties}
          disabled={readOnly || !colorProperties.length}
          allowNone
          onPick={(id) => store.updateView({ options: { colorProperty: id } })}
        />
        <span className="flex-1" />
        {loadingMore ? (
          <Loader2
            size={14}
            className="easel-spin mx-1.5 text-[var(--text-secondary)]"
            aria-label="Loading rows"
          />
        ) : loadFailed ? (
          <button
            type="button"
            onClick={() => void store.loadMore()}
            className={toolbarButtonClass}
          >
            Couldn’t load every row · Try again
          </button>
        ) : null}
        <button
          type="button"
          onClick={fitAll}
          disabled={!visiblePoints.length}
          className={toolbarButtonClass}
        >
          <Maximize size={14} aria-hidden /> Fit all
        </button>
        <button
          type="button"
          aria-pressed={showUnlocated}
          onClick={() => setShowUnlocated((v) => !v)}
          className={cn(
            toolbarButtonClass,
            showUnlocated && "bg-[var(--bg-hover)] text-[var(--text-primary)]",
          )}
        >
          <MapPinOff size={14} aria-hidden /> No location
          <span className="tabular-nums text-[var(--text-secondary)]">
            {unlocated.length.toLocaleString("en-GB")}
            {hasMore ? "+" : ""}
          </span>
        </button>
      </div>

      {capped && total > PIN_CAP ? (
        <div className="text-[12px] text-[var(--text-secondary)]">
          Showing the first {PIN_CAP.toLocaleString("en-GB")} pins of{" "}
          {total.toLocaleString("en-GB")} rows.
        </div>
      ) : null}

      {empty ? (
        <EmptyState
          compact
          icon={<MapPin size={16} />}
          title="No rows yet"
          description="Rows with a location show up here as pins."
        />
      ) : (
        <div className="flex gap-2 max-sm:flex-col">
          <div className="relative min-w-0 flex-1">
            <SlippyMap
              viewport={viewport}
              onViewportChange={setViewport}
              onResize={onResize}
              onBackgroundClick={() => setSelected(null)}
              className="h-[min(70vh,600px)] min-h-[320px] w-full"
            >
              {viewport
                ? clusters.map((cluster) => {
                    const at = toScreen(viewport, cluster.lat, cluster.lng);
                    if (
                      at.x < -60 ||
                      at.y < -60 ||
                      at.x > size.width + 60 ||
                      at.y > size.height + 60
                    )
                      return null;
                    return cluster.count > 1 ? (
                      <button
                        key={cluster.key}
                        type="button"
                        data-map-control
                        aria-label={`${cluster.count} rows, zoom in`}
                        onClick={() => onClusterClick(cluster)}
                        className="easel-hover absolute flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--accent-fill)] text-[13px] font-medium tabular-nums text-white ring-4 ring-[var(--accent-bg)] focus-visible:outline-offset-4"
                        style={{ left: at.x, top: at.y }}
                      >
                        {cluster.count}
                      </button>
                    ) : (
                      <Pin
                        key={cluster.key}
                        row={rowById.get(cluster.points[0]!.id)}
                        color={cluster.points[0]!.color}
                        active={selected?.includes(cluster.points[0]!.id) ?? false}
                        x={at.x}
                        y={at.y}
                        onClick={(event) => openPin(cluster.points[0]!.id, event)}
                      />
                    );
                  })
                : null}
              {anchor && selectedRows.length && viewport ? (
                <PinCard
                  rows={selectedRows}
                  database={database.properties}
                  visibleIds={view.visibleProperties ?? []}
                  placeId={placeProperty.id}
                  x={anchor.x}
                  y={anchor.y}
                  width={size.width}
                  height={size.height}
                  autoFocus={cardFocus}
                  onOpen={(id) => openRow(id)}
                  onClose={closeCard}
                  onChange={(rowId, propertyId, value) => updateValue(rowId, propertyId, value)}
                />
              ) : null}
              {viewport && !visiblePoints.length && !loadingMore ? (
                <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center">
                  <span
                    className="rounded-[6px] bg-[var(--bg-primary)] px-3 py-1.5 text-[13px] text-[var(--text-secondary)]"
                    style={{ boxShadow: "var(--shadow-card)" }}
                  >
                    No rows have a location yet
                  </span>
                </div>
              ) : null}
            </SlippyMap>
          </div>
          {showUnlocated ? (
            <aside
              aria-label="Rows with no location"
              className="flex max-h-[min(70vh,600px)] min-h-[320px] w-[240px] shrink-0 flex-col overflow-hidden rounded-[8px] bg-[var(--bg-primary)] max-sm:max-h-[320px] max-sm:min-h-0 max-sm:w-full"
              style={{ boxShadow: "var(--shadow-card)" }}
            >
              <div className="flex h-9 shrink-0 items-center gap-1.5 pl-3 pr-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                No location
                <span className="tabular-nums">{unlocated.length.toLocaleString("en-GB")}</span>
                <button
                  type="button"
                  aria-label="Close list"
                  onClick={() => setShowUnlocated(false)}
                  className="easel-hover ml-auto flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="easel-scroll flex-1 overflow-y-auto px-1 pb-1">
                {unlocated.length ? (
                  unlocated.map((row) => (
                    <RowContextMenu key={row.id} rowId={row.id}>
                      <button
                        type="button"
                        onClick={() => openRow(row.id)}
                        className="easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
                      >
                        <PageIcon icon={row.icon} size={16} />
                        <span className="min-w-0 flex-1 truncate">{row.title || "Untitled"}</span>
                      </button>
                    </RowContextMenu>
                  ))
                ) : (
                  <div className="px-2 py-3 text-[13px] text-[var(--text-secondary)]">
                    Every row has a location.
                  </div>
                )}
              </div>
            </aside>
          ) : null}
        </div>
      )}
    </div>
  );
}

function PropertyPicker({
  label,
  value,
  options,
  disabled,
  allowNone,
  onPick,
}: {
  label: string;
  value: PropertyDTO | undefined;
  options: PropertyDTO[];
  disabled?: boolean;
  allowNone?: boolean;
  onPick: (id: string | null) => void;
}) {
  return (
    <Menu>
      <MenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          className={cn(toolbarButtonClass, "disabled:cursor-default disabled:opacity-100")}
        >
          <span className="text-[var(--text-secondary)]">{label}</span>
          <span className="max-w-[140px] truncate text-[var(--text-primary)]">
            {value?.name ?? "None"}
          </span>
          {!disabled ? (
            <ChevronDown size={14} className="text-[var(--text-tertiary)]" aria-hidden />
          ) : null}
        </button>
      </MenuTrigger>
      <MenuContent align="start" className="w-[220px]">
        <MenuLabel>{label}</MenuLabel>
        <MenuRadioGroup
          value={value?.id ?? NONE}
          onValueChange={(id) => onPick(id === NONE ? null : id)}
        >
          {allowNone ? <MenuRadioItem value={NONE}>None</MenuRadioItem> : null}
          {options.map((option) => (
            <MenuRadioItem key={option.id} value={option.id}>
              {option.name}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function Pin({
  row,
  color,
  active,
  x,
  y,
  onClick,
}: {
  row: RowDTO | undefined;
  color: string | null | undefined;
  active: boolean;
  x: number;
  y: number;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const fill = pinColor(color);
  const pin = (
    <button
      type="button"
      data-map-control
      aria-label={row?.title || "Untitled"}
      onClick={onClick}
      className={cn(
        "easel-hover group absolute flex -translate-x-1/2 -translate-y-full flex-col items-center outline-none",
        active && "z-10",
      )}
      style={{ left: x, top: y }}
    >
      <span
        // The ring is an outline: the pin's inline shadow would hide a ring utility.
        className="flex h-[30px] w-[30px] items-center justify-center rounded-full border-2 border-[var(--bg-primary)] text-white outline-[var(--accent)] transition-transform duration-[var(--dur-fade)] group-hover:scale-110 group-focus-visible:scale-110 group-focus-visible:outline-2 group-focus-visible:outline-offset-2"
        style={{
          background: fill,
          boxShadow: "var(--shadow-card-hover)",
          transform: active ? "scale(1.12)" : undefined,
        }}
      >
        {row?.icon ? (
          <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[var(--bg-primary)]">
            <PageIcon icon={row.icon} size={13} fallback={false} />
          </span>
        ) : (
          <span className="h-2 w-2 rounded-full bg-[var(--bg-primary)]" />
        )}
      </span>
      <span
        className="-mt-[3px] h-2 w-2 rotate-45"
        style={{ background: fill, boxShadow: "var(--shadow-card)" }}
      />
    </button>
  );
  return row ? <RowContextMenu rowId={row.id}>{pin}</RowContextMenu> : pin;
}

function PinCard({
  rows,
  database,
  visibleIds,
  placeId,
  x,
  y,
  width,
  height,
  autoFocus,
  onOpen,
  onClose,
  onChange,
}: {
  autoFocus?: boolean;
  rows: RowDTO[];
  database: PropertyDTO[];
  visibleIds: string[];
  placeId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  onOpen: (id: string) => void;
  onClose: () => void;
  onChange: (rowId: string, propertyId: string, value: unknown) => void;
}) {
  const cardProps = database.filter(
    (p) => visibleIds.includes(p.id) && p.type !== "title" && p.id !== placeId,
  );
  const left = Math.min(Math.max(8, x - CARD_WIDTH / 2), Math.max(8, width - CARD_WIDTH - 8));
  const placeAbove = y > 190 || y > height / 2;
  const card = useRef<HTMLDivElement | null>(null);
  const first = rows[0]?.id;
  useEffect(() => {
    if (autoFocus && first) card.current?.querySelector<HTMLElement>("[data-open-row]")?.focus();
  }, [autoFocus, first]);
  return (
    <div
      ref={card}
      role="dialog"
      aria-label={rows.length === 1 ? rows[0]!.title || "Untitled" : `${rows.length} rows here`}
      data-map-control
      data-map-scroll
      data-pin-card
      className="easel-scroll absolute z-20 max-h-[300px] cursor-default overflow-y-auto rounded-[8px] bg-[var(--bg-primary)] p-1"
      style={{
        width: CARD_WIDTH,
        left,
        ...(placeAbove ? { bottom: Math.max(8, height - y + 46) } : { top: y + 12 }),
        boxShadow: "var(--shadow-card-hover)",
      }}
    >
      <div className="flex justify-end px-1 pt-0.5">
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="easel-hover flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        >
          <X size={14} />
        </button>
      </div>
      {rows.map((row) => {
        const place = row.values[placeId] as PlaceValue | null | undefined;
        const shown = cardProps.filter((p) => !isEmptyValue(row.values[p.id])).slice(0, 3);
        return (
          <RowContextMenu key={row.id} rowId={row.id}>
            <div className="rounded-[6px] px-2 pb-2 data-[state=open]:bg-[var(--bg-hover)]">
              <div className="flex items-start gap-1.5">
                <PageIcon icon={row.icon} size={16} fallback={false} className="mt-0.5" />
                <span className="min-w-0 break-words text-[14px] font-medium leading-[20px]">
                  {row.title || "Untitled"}
                </span>
              </div>
              {place?.address || place?.name ? (
                <div className="mt-1 line-clamp-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
                  {place.address ?? place.name}
                </div>
              ) : null}
              {shown.length ? (
                <div className="mt-1.5 flex flex-col gap-1">
                  {shown.map((property) => (
                    <CardProperty
                      key={property.id}
                      property={property}
                      row={row}
                      onChange={(value) => onChange(row.id, property.id, value)}
                    />
                  ))}
                </div>
              ) : null}
              <button
                type="button"
                data-open-row
                onClick={() => onOpen(row.id)}
                className="easel-hover easel-press mt-2 flex h-7 w-full items-center justify-center rounded-[6px] bg-[var(--bg-hover)] text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
              >
                Open page
              </button>
            </div>
          </RowContextMenu>
        );
      })}
    </div>
  );
}
