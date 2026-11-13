import { Skeleton } from "@/ui/skeleton";

/** The map view's frame while its rows load: its toolbar and a map box of the same size. */
export function MapViewSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      <div className="flex h-7 items-center gap-3 px-2">
        <Skeleton className="h-[13px] w-[120px]" />
        <Skeleton className="h-[13px] w-[96px]" />
        <Skeleton className="ml-auto h-[13px] w-[56px]" />
        <Skeleton className="h-[13px] w-[88px]" />
      </div>
      <Skeleton className="h-[min(70vh,600px)] min-h-[320px] w-full" radius={12} />
    </div>
  );
}
