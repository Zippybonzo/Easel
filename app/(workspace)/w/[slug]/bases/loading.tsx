import { IndexSkeleton } from "@/bases/ui/bases-index";
import { SkeletonChain } from "@/ui/reveal";

export default function BasesLoading() {
  return (
    <SkeletonChain>
      <IndexSkeleton />
    </SkeletonChain>
  );
}
