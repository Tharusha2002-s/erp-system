import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

// Loading placeholders sized like the real content, so nothing jumps when
// the data streams in.

/** Same frame as the KPI groups (4 groups of 4 cards), so nothing jumps when they stream in. */
export function KpiCardsSkeleton() {
  return (
    <div className="flex flex-col gap-7" aria-busy="true" aria-label="Loading summary">
      {Array.from({ length: 4 }, (_, group) => (
        <div key={group} className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-28" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Card key={index} className="gap-3 px-5 py-4 shadow-xs">
                <div className="flex items-start justify-between">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="size-9 rounded-lg" />
                </div>
                <Skeleton className="h-8 w-36" />
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 w-44" />
              </Card>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SectionSkeleton({ title, rows = 4, chart = false }: { title: string; rows?: number; chart?: boolean }) {
  return (
    <Card aria-busy="true" aria-label={`Loading ${title}`}>
      <CardHeader>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-56" />
      </CardHeader>
      <CardContent>
        {chart ? (
          <Skeleton className="h-56 w-full" />
        ) : (
          <div className="flex flex-col gap-4">
            {Array.from({ length: rows }, (_, index) => (
              <div key={index} className="flex items-center justify-between gap-3">
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-44" />
                </div>
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function GreetingSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-4 w-72 max-w-full" />
    </div>
  );
}
