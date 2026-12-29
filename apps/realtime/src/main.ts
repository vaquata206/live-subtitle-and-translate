import { createDb } from '@lst/db';
import { buildServer } from './server';
import { createRealtimeDeps } from './persistence';

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? '0.0.0.0';
const deps = createRealtimeDeps(createDb());

const app = await buildServer({
  deps,
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
});

let cleanupTask: Promise<void> | undefined;

/**
 * Deletes one bounded batch of expired viewer replay payloads without overlapping an active run.
 * Inputs: None; the realtime persistence dependency supplies the expiry cutoff and batch limit.
 * Output: A promise that settles after deletion or safe failure reporting.
 * Errors: Database errors are logged with a safe code and swallowed so the next interval can retry.
 * Side effects: Deletes expired replay rows and writes count-only success or safe failure logs.
 * Constraints: Only one cleanup batch may run at a time; meeting history is never modified.
 */
const runReplayCleanup = (): Promise<void> => {
  if (cleanupTask) return cleanupTask;
  cleanupTask = (async () => {
    try {
      const deleted = await deps.cleanupExpiredViewerEvents();
      if (deleted > 0)
        app.log.info({ code: 'VIEWER_REPLAY_CLEANUP_COMPLETED', deleted }, 'expired replay rows deleted');
    } catch {
      // Keep realtime available; the next scheduled run retries the expired rows.
      app.log.error({ code: 'VIEWER_REPLAY_CLEANUP_FAILED' }, 'expired replay cleanup failed');
    } finally {
      cleanupTask = undefined;
    }
  })();
  return cleanupTask;
};
// Schedule the cleanup in the existing realtime process; the first batch runs after the listener is ready.
const cleanupTimer = setInterval(() => void runReplayCleanup(), 60_000);
cleanupTimer.unref();

/**
 * Stops scheduled cleanup and closes the realtime server after any active cleanup batch settles.
 * Inputs: `signal` is the operating-system shutdown signal used for the log record.
 * Output: Resolves after cleanup and server shutdown complete.
 * Errors: Propagates server-close failures; cleanup failures are logged and handled by the scheduler.
 * Side effects: Clears the cleanup timer, waits for an active batch, closes Fastify, and exits the process.
 * Constraints: Does not interrupt a database cleanup statement already in progress.
 */
const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  clearInterval(cleanupTimer);
  if (cleanupTask) await cleanupTask;
  await app.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port, host });
void runReplayCleanup();
