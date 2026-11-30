/**
 * Background worker.
 *
 * Runs inside the API process (single container) on a fixed interval and drains
 * the PostgreSQL job queue. Claims are atomic, so running a second instance is
 * safe. Providers that are not configured - or whose adapter has no real
 * generation call yet - cause an explicit failure with a refund, never a fake
 * asset.
 */
import { config } from './config.js';
import { processQueuedJobs, pollProviderJobs } from './jobs/service.js';
import { cleanupExpiredSessions } from './auth/session.js';
import { cleanupRateLimits } from './lib/ratelimit.js';
import { logger } from './lib/logger.js';

let timer: NodeJS.Timeout | null = null;
let running = false;
let ticks = 0;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await processQueuedJobs(2);
    await pollProviderJobs(5);
    ticks += 1;
    // Housekeeping roughly every minute (30 ticks at the default 2s interval).
    if (ticks % 30 === 0) {
      await cleanupExpiredSessions().catch((error) => logger.warn('worker.session_cleanup_failed', { error }));
      await cleanupRateLimits().catch((error) => logger.warn('worker.ratelimit_cleanup_failed', { error }));
    }
  } catch (error) {
    logger.error('worker.tick_failed', { error });
  } finally {
    running = false;
  }
}

export function startWorker(): void {
  if (timer || !config.workerEnabled) return;
  const interval = Math.max(1000, config.workerPollMs);
  timer = setInterval(() => {
    void tick();
  }, interval);
  timer.unref?.();
  logger.info('worker.started', { intervalMs: interval });
}

export function stopWorker(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  logger.info('worker.stopped');
}
