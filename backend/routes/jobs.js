import fs from 'node:fs/promises';
import { Scheduler } from '../services/scheduler.js';

export function jobsRoutes(fastify, { store, scheduler, executor, runJob }) {
  fastify.get('/api/jobs', async () => {
    return store.getJobs();
  });

  fastify.post('/api/jobs', async (req, reply) => {
    const { name, prompt, workingDirectory, cron, enabled, suggestedActions, timeout } = req.body;

    if (!name || !prompt || !workingDirectory || !cron) {
      return reply.status(400).send({ error: 'Missing required fields: name, prompt, workingDirectory, cron' });
    }

    if (!Scheduler.isValidCron(cron)) {
      return reply.status(400).send({ error: 'Invalid cron expression' });
    }

    try {
      const stat = await fs.stat(workingDirectory);
      if (!stat.isDirectory()) {
        return reply.status(400).send({ error: 'workingDirectory is not a directory' });
      }
    } catch {
      return reply.status(400).send({ error: 'workingDirectory does not exist' });
    }

    const job = await store.createJob({ name, prompt, workingDirectory, cron, enabled, suggestedActions, timeout });

    if (job.enabled) {
      scheduler.register(job.id, job.cron, () => runJob(job.id));
    }

    return reply.status(201).send(job);
  });

  fastify.put('/api/jobs/:id', async (req, reply) => {
    const { id } = req.params;

    if (req.body.cron && !Scheduler.isValidCron(req.body.cron)) {
      return reply.status(400).send({ error: 'Invalid cron expression' });
    }

    try {
      const job = await store.updateJob(id, req.body);
      scheduler.unregister(id);
      if (job.enabled) {
        scheduler.register(id, job.cron, () => runJob(id));
      }
      return job;
    } catch (err) {
      return reply.status(404).send({ error: err.message });
    }
  });

  fastify.delete('/api/jobs/:id', async (req, reply) => {
    const { id } = req.params;
    try {
      scheduler.unregister(id);
      await store.deleteJob(id);
      return reply.status(204).send();
    } catch (err) {
      return reply.status(404).send({ error: err.message });
    }
  });

  fastify.post('/api/jobs/:id/run', async (req, reply) => {
    const { id } = req.params;
    try {
      await store.getJob(id);
      runJob(id);
      return { status: 'started' };
    } catch (err) {
      return reply.status(404).send({ error: err.message });
    }
  });
}
