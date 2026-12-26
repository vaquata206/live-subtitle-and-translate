import { Skeleton } from '@lst/ui/components/skeleton';
import styles from './meeting-detail.module.css';

export function MeetingDetailContentSkeleton() {
  return (
    <div className="grid gap-7" role="status">
      <span className="sr-only">Đang tải thông tin cuộc họp…</span>
      <div className={styles.header} aria-hidden="true">
        <Skeleton className="mb-3 h-4 w-28" />
        <Skeleton className="h-9 w-80 max-w-full" />
      </div>
      <div className="grid gap-4" aria-hidden="true">
        <Skeleton className="h-5 w-40" />
        <div className={styles.metadata}>
          {[0, 1, 2, 3].map((item) => (
            <div className="grid gap-2" key={item}>
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-4 w-36 max-w-full" />
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-3" aria-hidden="true">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-5/6" />
      </div>
    </div>
  );
}

export function MeetingDetailPageSkeleton() {
  return (
    <main className={styles.page}>
      <Skeleton className="h-5 w-40" aria-hidden="true" />
      <MeetingDetailContentSkeleton />
    </main>
  );
}
