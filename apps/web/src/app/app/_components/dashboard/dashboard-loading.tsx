import { Skeleton } from '@lst/ui/components/skeleton';
import styles from './dashboard.module.css';

export function DashboardMetricsSkeleton() {
  return (
    <div className={styles.metricGrid} aria-hidden="true">
      {[0, 1, 2].map((item) => (
        <div key={item} className={`${styles.metric} grid rounded-xl border`}>
          <Skeleton className="h-4 w-28 max-w-full" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-3 w-36 max-w-full" />
        </div>
      ))}
    </div>
  );
}

export function DashboardMeetingsSkeleton() {
  return (
    <div className="grid gap-3 p-4" aria-hidden="true">
      {[0, 1, 2].map((item) => (
        <div key={item} className="flex items-center gap-4">
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-24" />
        </div>
      ))}
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <main role="status" aria-label="Đang tải tổng quan">
      <span className="sr-only">Đang tải tổng quan…</span>
      <div className={styles.dashboard} aria-hidden="true">
        <div className={styles.header}>
          <div className="grid w-full gap-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-8 w-64 max-w-full" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
        </div>
        <div className={styles.periodSection}>
          <Skeleton className="h-10 w-40" />
          <Skeleton className="h-10 w-56 max-w-full" />
        </div>
        <div className={styles.metricsSection}>
          <Skeleton className="h-5 w-32" />
          <DashboardMetricsSkeleton />
        </div>
        <div className={styles.workspaceColumn}>
          <div className={styles.meetingsSection}>
            <div className={styles.metricsHeading}>
              <Skeleton className="h-5 w-48" />
            </div>
            <DashboardMeetingsSkeleton />
          </div>
          <Skeleton className="h-36 w-full" />
        </div>
        <div className={styles.sideColumn}>
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    </main>
  );
}
