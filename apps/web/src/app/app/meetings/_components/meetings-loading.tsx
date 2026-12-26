import { Skeleton } from '@lst/ui/components/skeleton';
import styles from './meetings-list.module.css';

export function MeetingsResultsSkeleton() {
  return (
    <div className={styles.meetingList} aria-hidden="true">
      {[0, 1, 2, 3].map((item) => (
        <div className={styles.meeting} key={item}>
          <Skeleton className="size-10 shrink-0" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-3 w-40 max-w-full" />
          </div>
          <Skeleton className="h-4 w-24" />
        </div>
      ))}
    </div>
  );
}

export function MeetingsPageSkeleton() {
  return (
    <main className={styles.page} role="status" aria-label="Đang tải cuộc họp">
      <span className="sr-only">Đang tải cuộc họp…</span>
      <div className={styles.header} aria-hidden="true">
        <div className="grid w-full gap-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-9 w-48 max-w-full" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
      </div>
      <div className={styles.tabs} aria-hidden="true">
        <Skeleton className="mb-3 h-6 w-32" />
        <Skeleton className="mb-3 h-6 w-32" />
      </div>
      <MeetingsResultsSkeleton />
    </main>
  );
}
