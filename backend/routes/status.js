export function statusRoute(fastify, { store }) {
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
          lastStatus: lastResult?.status ?? null,
          lastExcerpt: lastResult?.excerpt ?? null,
          lastRunAt: lastResult?.finishedAt ?? null,
        };
      })
    );
    return { status: 'ok', jobs: jobSummaries };
  });
}
