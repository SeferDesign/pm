import { Skeleton } from '../components/ui/skeleton.js';

// Shown at once while a page fetches its data, so a click answers before the server has, instead of the old page sitting there.
export default function Loading() {
  return (
    <div className="grid gap-6" role="status" aria-label="Loading">
      <div className="grid gap-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid gap-2">
        {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-12 w-full" />)}
      </div>
    </div>
  );
}
