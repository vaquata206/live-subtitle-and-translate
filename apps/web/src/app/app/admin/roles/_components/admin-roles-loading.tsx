import { Skeleton } from '@lst/ui/components/skeleton';

export function AdminRolesSkeleton() {
  return (
    <main className="mx-auto grid w-full gap-5" role="status">
      <span className="sr-only">Đang tải vai trò và người dùng…</span>
      <div className="grid gap-3" aria-hidden="true">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-9 w-64 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3" aria-hidden="true">
        {[0, 1, 2].map((item) => (
          <Skeleton key={item} className="h-20 w-full" />
        ))}
      </div>
      <div className="grid gap-3 rounded-xl border p-3" aria-hidden="true">
        <Skeleton className="h-11 w-full" />
        {[0, 1, 2, 3].map((item) => (
          <Skeleton key={item} className="h-16 w-full" />
        ))}
      </div>
    </main>
  );
}
