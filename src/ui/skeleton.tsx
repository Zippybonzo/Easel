export function Skeleton({
  className,
  style,
}: { className?: string; style?: React.CSSProperties }) {
  return <div className={`easel-skeleton ${className ?? ""}`} style={style} aria-hidden />;
}

export function PageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[708px] px-[var(--editor-gutter)] pt-16 sm:pt-24">
      <Skeleton className="mb-8 h-[48px] w-2/3" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-[20px] w-full" />
        <Skeleton className="h-[20px] w-[92%]" />
        <Skeleton className="h-[20px] w-[78%]" />
        <Skeleton className="mt-4 h-[20px] w-[85%]" />
        <Skeleton className="h-[20px] w-[60%]" />
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="flex flex-col">
      <Skeleton className="h-[34px] w-full" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex gap-px border-b border-[var(--border)]">
          <Skeleton className="my-1 h-[24px] flex-[2]" />
          <Skeleton className="my-1 h-[24px] flex-1" />
          <Skeleton className="my-1 h-[24px] flex-1" />
        </div>
      ))}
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
