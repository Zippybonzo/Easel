"use client";

import { type RefObject, useEffect, useLayoutEffect, useState } from "react";

/** Whether the element is on (or near) the screen, so off-screen widgets wait to load. */
export function useInView(ref: RefObject<Element | null>, rootMargin = "240px"): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (records) => {
        const record = records[records.length - 1];
        if (record) setInView(record.isIntersecting);
      },
      { rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, rootMargin]);
  return inView;
}

/**
 * Whether the element is narrower than `threshold`. Measured rather than a container
 * query: a query container contains layout, which would pin the fixed side peek and drag
 * previews of the views inside widgets to the widget instead of the window.
 */
export function useNarrow(ref: RefObject<Element | null>, threshold = 560): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setNarrow(node.getBoundingClientRect().width < threshold);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, threshold]);
  return narrow;
}
