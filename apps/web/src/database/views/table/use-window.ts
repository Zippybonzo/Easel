"use client";

import { usePrinting } from "@/ui/print";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type ScrollHost, isWindow, scrollParentOf, viewportOf } from "./dom";
import { COLUMN_VIRTUAL_THRESHOLD, GUTTER_WIDTH } from "./layout";
import {
  type ColumnWindow,
  type Span,
  columnWindow,
  rowSpan,
  sameSpan,
  visibleSpan,
} from "./virtual";

const ROW_OVERSCAN = 12;
const INITIAL_ROWS = 60;

export function useRowWindow(
  bodyRef: RefObject<HTMLDivElement | null>,
  offsets: Float64Array,
  rescanKey: unknown,
) {
  const count = offsets.length - 1;
  const [windowed, setSpan] = useState<Span>({ start: 0, end: Math.min(count, INITIAL_ROWS) });
  const printing = usePrinting();
  const span = useMemo(() => rowSpan(windowed, count, printing), [windowed, count, printing]);
  const offsetsRef = useRef(offsets);
  offsetsRef.current = offsets;
  const hostRef = useRef<ScrollHost | null>(null);

  const update = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    const view = viewportOf(hostRef.current ?? window);
    const top = body.getBoundingClientRect().top - view.top;
    const next = visibleSpan(offsetsRef.current, -top, -top + view.height, ROW_OVERSCAN);
    setSpan((prev) => (sameSpan(prev, next) ? prev : next));
  }, [bodyRef]);

  useLayoutEffect(() => {
    update();
  }, [offsets, update]);

  useEffect(() => {
    const host = scrollParentOf(bodyRef.current);
    hostRef.current = host;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    host.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer =
      isWindow(host) || typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (observer && !isWindow(host)) observer.observe(host);
    update();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      host.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
    };
  }, [rescanKey, update, bodyRef]);

  return { span, hostRef, update, printing };
}

export function useColumnWindow(
  scrollerRef: RefObject<HTMLDivElement | null>,
  headerRef: RefObject<HTMLDivElement | null>,
  widths: number[],
  frozen: number,
) {
  const printing = usePrinting();
  const threshold = printing ? Number.POSITIVE_INFINITY : COLUMN_VIRTUAL_THRESHOLD;
  const virtual = widths.length > threshold;
  const compute = useCallback(
    (): ColumnWindow =>
      columnWindow({
        widths,
        frozen,
        scrollLeft: scrollerRef.current?.scrollLeft ?? 0,
        viewport: scrollerRef.current?.clientWidth ?? 1600,
        origin: GUTTER_WIDTH,
        threshold,
      }),
    [widths, frozen, scrollerRef, threshold],
  );
  const [window_, setWindow] = useState<ColumnWindow>(compute);
  const computeRef = useRef(compute);
  computeRef.current = compute;

  useLayoutEffect(() => {
    const next = compute();
    setWindow((prev) => (sameWindow(prev, next) ? prev : next));
  }, [compute]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let frame = 0;
    const onScroll = () => {
      if (headerRef.current) headerRef.current.scrollLeft = scroller.scrollLeft;
      if (!virtual || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = computeRef.current();
        setWindow((prev) => (sameWindow(prev, next) ? prev : next));
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onScroll);
    observer?.observe(scroller);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", onScroll);
      observer?.disconnect();
    };
  }, [scrollerRef, headerRef, virtual]);

  // The stored window is only refreshed after a render, so when a column is removed (its
  // property deleted) the first render would still index the old, longer range. Recomputed here
  // for this render, the window never names a column that is no longer there.
  return window_.end > widths.length || window_.start > widths.length ? compute() : window_;
}

const sameWindow = (a: ColumnWindow, b: ColumnWindow) =>
  a.start === b.start &&
  a.end === b.end &&
  a.before === b.before &&
  a.after === b.after &&
  a.virtual === b.virtual;

/** The element's inner width, kept current as it resizes; null until it has been measured. */
export function useElementWidth(ref: RefObject<HTMLElement | null>, ready: boolean): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!ready || !node) return;
    const measure = () => setWidth(node.clientWidth || null);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, ready]);
  return width;
}
