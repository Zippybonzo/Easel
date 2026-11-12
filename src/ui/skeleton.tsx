export function Skeleton({
  className,
  style,
  radius,
}: { className?: string; style?: React.CSSProperties; radius?: number | string }) {
  // `.easel-skeleton` is unlayered, so its border-radius beats Tailwind's rounded-* utilities.
  const merged = radius === undefined ? style : { ...style, borderRadius: radius };
  return <div className={`easel-skeleton ${className ?? ""}`} style={merged} aria-hidden />;
}

/** A wireframe whose outlines (borders, card frames) fade in with the skeleton bars. */
function Frame({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={`easel-skeleton-frame ${className ?? ""}`} aria-hidden>
      {children}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[708px] px-[var(--editor-gutter)] pt-16 sm:pt-24">
      <Skeleton className="mb-8 h-[48px] w-2/3" />
      <PageBodySkeleton />
    </div>
  );
}

/** Text line: a bar sitting in a row as tall as one line of body text. */
function Line({ width, tall }: { width: string; tall?: boolean }) {
  return (
    <div className={`flex items-center ${tall ? "h-[40px] pt-2" : "h-[27px]"}`}>
      <Skeleton className={tall ? "h-[18px]" : "h-[13px]"} style={{ width }} />
    </div>
  );
}

function Bullet({ width }: { width: string }) {
  return (
    <div className="flex h-[27px] items-center gap-2.5 pl-1">
      <Skeleton className="h-[6px] w-[6px] shrink-0" radius={9999} />
      <Skeleton className="h-[13px]" style={{ width }} />
    </div>
  );
}

/** The body of a page: paragraphs, a heading and a short list, shaped like real blocks. */
export function PageBodySkeleton() {
  return (
    <div className="flex flex-col gap-[3px] pt-[3px]" aria-hidden>
      <Line width="96%" />
      <Line width="89%" />
      <Line width="71%" />
      <div className="h-[18px]" />
      <Line width="38%" tall />
      <Bullet width="58%" />
      <Bullet width="46%" />
      <Bullet width="63%" />
      <div className="h-[18px]" />
      <Line width="93%" />
      <Line width="44%" />
    </div>
  );
}

const CELL_WIDTHS = ["72%", "48%", "86%", "38%", "64%", "55%", "80%", "42%", "68%", "30%"];
const cellWidth = (row: number, col: number) =>
  CELL_WIDTHS[(row * 3 + col * 7) % CELL_WIDTHS.length];
const TABLE_COLUMNS = ["flex-[2.2]", "flex-1", "flex-1", "flex-[1.2]"];

export function TableSkeleton({ rows = 8, rowHeight = 33 }: { rows?: number; rowHeight?: number }) {
  return (
    <Frame className="flex flex-col">
      <div className="flex h-[36px] border-y border-[var(--border)]">
        {TABLE_COLUMNS.map((flex, col) => (
          <div
            key={flex + col}
            className={`${flex} flex min-w-0 items-center gap-1.5 border-r border-[var(--border)] px-2 last:border-r-0`}
          >
            <Skeleton className="h-[13px] w-[13px] shrink-0" />
            <Skeleton className="h-[11px]" style={{ width: col === 0 ? "40%" : "56%" }} />
          </div>
        ))}
      </div>
      {Array.from({ length: rows }).map((_, row) => (
        <div
          key={row}
          className="flex border-b border-[var(--border)]"
          style={{ height: rowHeight }}
        >
          {TABLE_COLUMNS.map((flex, col) => (
            <div
              key={flex + col}
              className={`${flex} flex min-w-0 items-center border-r border-[var(--border)] px-2 last:border-r-0`}
            >
              <Skeleton className="h-[12px]" style={{ width: cellWidth(row, col) }} />
            </div>
          ))}
        </div>
      ))}
    </Frame>
  );
}

const BOARD_COLUMNS = [3, 2, 4, 1];

export function BoardSkeleton() {
  return (
    <Frame className="flex gap-3 overflow-hidden">
      {BOARD_COLUMNS.map((cards, col) => (
        <div key={col} className="flex w-[260px] shrink-0 flex-col gap-2">
          <div className="flex h-[30px] items-center gap-2 px-1">
            <Skeleton
              className="h-[18px]"
              radius={9999}
              style={{ width: 56 + ((col * 23) % 40) }}
            />
            <Skeleton className="h-[11px] w-4" />
          </div>
          {Array.from({ length: cards }).map((_, card) => (
            <div
              key={card}
              className="flex flex-col gap-2 rounded-[10px] border border-[var(--border)] p-2.5"
            >
              <Skeleton className="h-[13px]" style={{ width: cellWidth(col, card) }} />
              {(col + card) % 2 === 0 ? <Skeleton className="h-[16px] w-14" radius={9999} /> : null}
            </div>
          ))}
        </div>
      ))}
    </Frame>
  );
}

export function GallerySkeleton({ cards = 6 }: { cards?: number }) {
  return (
    <Frame className="grid grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))] gap-3">
      {Array.from({ length: cards }).map((_, card) => (
        <div key={card} className="overflow-hidden rounded-[10px] border border-[var(--border)]">
          <Skeleton className="h-[128px] w-full" radius={0} />
          <div className="flex flex-col gap-2 p-2.5">
            <Skeleton className="h-[13px]" style={{ width: cellWidth(card, 1) }} />
            <Skeleton className="h-[11px]" style={{ width: cellWidth(card, 2) }} />
          </div>
        </div>
      ))}
    </Frame>
  );
}

export function ListSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <Frame className="flex flex-col">
      {Array.from({ length: rows }).map((_, row) => (
        <div
          key={row}
          className="flex h-[38px] items-center gap-2 border-b border-[var(--border)] px-1"
        >
          <Skeleton className="h-[16px] w-[16px] shrink-0" />
          <Skeleton className="h-[13px]" style={{ width: `calc(${cellWidth(row, 0)} * 0.55)` }} />
          <div className="ml-auto flex gap-2">
            <Skeleton className="h-[16px] w-12" radius={9999} />
            {row % 3 === 0 ? <Skeleton className="h-[16px] w-16" /> : null}
          </div>
        </div>
      ))}
    </Frame>
  );
}

export function CalendarSkeleton() {
  return (
    <Frame className="flex flex-col">
      <div className="flex h-[40px] items-center gap-2">
        <Skeleton className="h-[16px] w-32" />
        <div className="ml-auto flex gap-1.5">
          <Skeleton className="h-[22px] w-[22px]" />
          <Skeleton className="h-[22px] w-12" />
          <Skeleton className="h-[22px] w-[22px]" />
        </div>
      </div>
      <div className="grid grid-cols-7 border-l border-t border-[var(--border)]">
        {Array.from({ length: 35 }).map((_, day) => (
          <div
            key={day}
            className="flex h-[96px] flex-col gap-1.5 border-b border-r border-[var(--border)] p-1.5"
          >
            <Skeleton className="ml-auto h-[11px] w-4" />
            {day % 5 === 2 || day % 7 === 4 ? (
              <Skeleton className="h-[18px]" style={{ width: cellWidth(day, 1) }} />
            ) : null}
          </div>
        ))}
      </div>
    </Frame>
  );
}

const TIMELINE_BARS: [number, number][] = [
  [4, 28],
  [18, 22],
  [10, 40],
  [30, 18],
  [8, 26],
  [44, 30],
];

export function TimelineSkeleton() {
  return (
    <Frame className="flex flex-col">
      <div className="flex h-[40px] items-center gap-2 border-b border-[var(--border)]">
        <Skeleton className="h-[14px] w-24" />
        <Skeleton className="ml-auto h-[22px] w-20" />
      </div>
      {TIMELINE_BARS.map(([left, width], row) => (
        <div key={row} className="relative h-[40px] border-b border-[var(--border)]">
          <Skeleton
            className="absolute top-[9px] h-[22px]"
            radius={6}
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        </div>
      ))}
    </Frame>
  );
}

export function FeedSkeleton({ items = 3 }: { items?: number }) {
  return (
    <Frame className="flex flex-col gap-3">
      {Array.from({ length: items }).map((_, item) => (
        <div
          key={item}
          className="flex flex-col gap-2.5 rounded-[10px] border border-[var(--border)] p-4"
        >
          <div className="flex items-center gap-2">
            <Skeleton className="h-[22px] w-[22px]" radius={9999} />
            <Skeleton className="h-[12px] w-28" />
          </div>
          <Skeleton className="h-[18px]" style={{ width: cellWidth(item, 0) }} />
          <Skeleton className="h-[13px] w-full" />
          <Skeleton className="h-[13px]" style={{ width: cellWidth(item, 2) }} />
        </div>
      ))}
    </Frame>
  );
}

const CHART_BARS = [46, 72, 58, 88, 64, 40, 76, 52];

export function ChartSkeleton() {
  return (
    <Frame className="flex h-[280px] items-end gap-3 border-b border-l border-[var(--border)] px-4 pt-6">
      {CHART_BARS.map((height, bar) => (
        <Skeleton
          key={bar}
          className="flex-1"
          radius="4px 4px 0 0"
          style={{ height: `${height}%` }}
        />
      ))}
    </Frame>
  );
}

/** A wireframe shaped like the given database layout while its rows load. */
export function DatabaseViewSkeleton({
  layout,
  rows = 8,
  rowHeight,
}: {
  layout: string;
  rows?: number;
  rowHeight?: number;
}) {
  switch (layout) {
    case "table":
      return <TableSkeleton rows={rows} rowHeight={rowHeight} />;
    case "board":
      return <BoardSkeleton />;
    case "gallery":
      return <GallerySkeleton cards={rows > 4 ? 6 : 3} />;
    case "list":
      return <ListSkeleton rows={Math.min(rows, 7)} />;
    case "calendar":
      return <CalendarSkeleton />;
    case "timeline":
      return <TimelineSkeleton />;
    case "feed":
      return <FeedSkeleton items={rows > 4 ? 3 : 2} />;
    case "chart":
      return <ChartSkeleton />;
  }
  return <Skeleton className="h-[240px] w-full" radius={10} />;
}

/** View tabs on the left, view actions and the New button on the right. */
export function DatabaseToolbarSkeleton() {
  return (
    <div className="flex min-h-9 items-center gap-3" aria-hidden>
      <Skeleton className="h-[14px] w-[72px]" />
      <Skeleton className="h-[14px] w-[56px]" />
      <div className="ml-auto flex items-center gap-1.5">
        <Skeleton className="h-[18px] w-[18px]" />
        <Skeleton className="h-[18px] w-[18px]" />
        <Skeleton className="h-[18px] w-[18px]" />
        <Skeleton className="ml-1 h-7 w-[64px]" radius={8} />
      </div>
    </div>
  );
}

/** A whole database before its schema arrives: the toolbar plus a table, the most common view. */
export function DatabaseSkeleton({
  rows = 8,
  layout = "table",
}: { rows?: number; layout?: string }) {
  return (
    <div className="flex w-full flex-col" aria-hidden>
      <DatabaseToolbarSkeleton />
      <div className="mt-2">
        <DatabaseViewSkeleton layout={layout} rows={rows} />
      </div>
    </div>
  );
}

export function SidebarSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-3">
      {Array.from({ length: 8 }).map((_, i) => (
        <Skeleton key={i} className="h-[27px] w-full" />
      ))}
    </div>
  );
}

/** Avatar circle plus two text lines per row, for comment, update and activity lists. */
export function PersonRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-1 p-2" aria-hidden>
      {Array.from({ length: rows }).map((_, row) => (
        <div key={row} className="flex gap-2 px-2 py-2">
          <Skeleton className="h-[22px] w-[22px] shrink-0" radius={9999} />
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
            <Skeleton className="h-[11px]" style={{ width: cellWidth(row, 0) }} />
            <Skeleton className="h-[11px]" style={{ width: `calc(${cellWidth(row, 2)} * 0.7)` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
