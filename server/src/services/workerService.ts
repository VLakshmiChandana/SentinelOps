import { jobRepo } from '../repositories/jobRepo.js';
import { investigationService } from './investigationService.js';
import { safeJsonParse } from '../db/connection.js';
import { logger } from '../utils/logger.js';

let timer: NodeJS.Timeout | null = null;
let activeJobs = 0;
const MAX_CONCURRENCY = 2;

async function processOne(): Promise<void> {
  if (activeJobs >= MAX_CONCURRENCY) return;
  const job = jobRepo.claimNext();
  if (!job) return;

  activeJobs++;
  logger.info('Processing background job', { jobId: job.id, type: job.job_type, attempt: job.attempts });
  try {
    const payload = safeJsonParse<Record<string, unknown>>(job.payload_json, {});
    if (job.job_type === 'run_investigation') {
      await investigationService.runPipeline(
        job.workspace_id,
        String(payload.incidentId),
        String(payload.triggeredBy || 'Background Worker')
      );
    } else {
      logger.warn('Unknown job type skipped', { jobType: job.job_type });
    }
    jobRepo.markCompleted(job.id);
    logger.info('Background job completed', { jobId: job.id, type: job.job_type });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('Background job failed', { jobId: job.id, type: job.job_type, msg });
    jobRepo.markFailed(job, msg);
  } finally {
    activeJobs--;
  }
}

export const workerService = {
  start(): void {
    if (timer) return;
    const recovered = jobRepo.recoverStale();
    if (recovered > 0) logger.info('Recovered stale background jobs', { recovered });

    timer = setInterval(() => {
      void processOne();
    }, 600);
    timer.unref();
    logger.info('Background job worker started', { pollMs: 600, maxConcurrency: MAX_CONCURRENCY });
  },

  kick(): void {
    void processOne();
  },

  stop(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
      logger.info('Background job worker stopped');
    }
  },
};
