import { Skeleton } from '@lst/ui/components/skeleton';

export function AdminRolesSkeleton() {
  return (
    <main className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 sm:px-6" role="status">
      <span className="sr-only">Đang tải vai trò và người dùng…</span>
      <div className="grid gap-3" aria-hidden="true">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-9 w-80 max-w-full" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid gap-6 lg:grid-cols-2" aria-hidden="true">
        <div className="grid content-start gap-3">
          <Skeleton className="h-5 w-28" />
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} className="h-20 w-full" />
          ))}
        </div>
        <div className="grid content-start gap-4 rounded-lg border p-4">
          <Skeleton className="h-6 w-36" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-10 w-28" />
        </div>
      </div>
      <div className="grid gap-3" aria-hidden="true">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    </main>
  );
}
