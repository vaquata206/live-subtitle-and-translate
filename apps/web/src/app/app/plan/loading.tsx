import styles from './plan-details.module.css';

export default function LoadingPlan() {
  return (
    <main className={styles.page} role="status" aria-label="Đang tải gói và quyền">
      <span className={styles.srOnly}>Đang tải gói và quyền…</span>
      <div className={styles.skeletonTitle} aria-hidden="true" />
      <div className={styles.skeletonBanner} aria-hidden="true" />
      <div className={styles.skeletonPanel} aria-hidden="true">
        <div />
        <div />
        <div />
        <div />
      </div>
    </main>
  );
}
