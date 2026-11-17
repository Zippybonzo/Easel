"use client";

import { useScrollEdges } from "@/database/ui/use-scroll-edges";
import { type ReactNode, useRef } from "react";

/**
 * The Jump back in row. It scrolls sideways, so the edge with more cards past it fades
 * (the same cue as a wide board) and touch scrolling snaps card by card.
 */
export function RecentRail({ count, children }: { count: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useScrollEdges(ref, [count]);
  return (
    <div
      ref={ref}
      // Room above the cards (pt-2, given back by -mt-1) for a hovered card's lift and shadow.
      className="easel-scroll easel-touch-scroll easel-edge-fade easel-snap-x -mx-1 -mt-1 flex gap-4 overflow-x-auto px-1 pb-3 pt-2"
    >
      {children}
    </div>
  );
}
