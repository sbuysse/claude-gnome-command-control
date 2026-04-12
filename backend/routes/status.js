import { Scheduler } from '../services/scheduler.js';

export function statusRoute(fastify, { store, executor }) {
  fastify.get('/api/status', async () => {
    const jobs = await store.getJobs();
    const jobSummaries = await Promise.all(
      jobs.map(async (job) => {
        const results = await store.getResults(job.id, 1);
        const lastResult = results[0] ?? null;
        return {
          id: job.id,
          name: job.name,
          enabled: job.enabled,
          cron: job.cron,
          nextRun: job.enabled ? Scheduler.nextCronOccurrence(job.cron) : null,
          lastStatus: lastResult?.status ?? null,
          lastExcerpt: lastResult?.excerpt ?? null,
          lastRunAt: lastResult?.finishedAt ?? null,
        };
      })
    );
    return { status: 'ok', jobs: jobSummaries };
  });

  fastify.get('/api/processes', async () => {
    const running = executor.getRunning();
    const jobs = await store.getJobs();
    const jobMap = Object.fromEntries(jobs.map((j) => [j.id, j]));
    return running.map((p) => ({
      jobId: p.jobId,
      jobName: jobMap[p.jobId]?.name ?? 'Unknown',
      pid: p.pid,
      startedAt: p.startedAt,
    }));
  });

  fastify.post('/api/processes/:jobId/kill', async (req, reply) => {
    const { jobId } = req.params;
    const killed = executor.kill(jobId);
    if (!killed) {
      return reply.status(404).send({ error: 'No running process for this job' });
    }
    return { status: 'killed' };
  });
}
