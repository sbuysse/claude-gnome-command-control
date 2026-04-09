import { broadcast } from './ws.js';
import { Executor } from '../services/executor.js';

export function resultsRoutes(fastify, { store, executor }) {
  fastify.get('/api/jobs/:id/results', async (req, reply) => {
    const { id } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    try {
      await store.getJob(id);
      return store.getResults(id, limit);
    } catch (err) {
      return reply.status(404).send({ error: err.message });
    }
  });

  fastify.get('/api/jobs/:id/results/:resultId', async (req, reply) => {
    const { id, resultId } = req.params;
    try {
      return await store.getResult(id, resultId);
    } catch (err) {
      return reply.status(404).send({ error: err.message });
    }
  });

  fastify.post('/api/jobs/:id/results/:resultId/followup', async (req, reply) => {
    const { id, resultId } = req.params;
    const { prompt } = req.body;

    if (!prompt) {
      return reply.status(400).send({ error: 'Missing required field: prompt' });
    }

    let job, parentResult;
    try {
      job = await store.getJob(id);
      parentResult = await store.getResult(id, resultId);
    } catch (err) {
      return reply.status(404).send({ error: err.message });
    }

    reply.status(202).send({ status: 'started' });

    const config = await store.getConfig();
    const timeout = job.timeout ?? config.defaultTimeout;

    broadcast('followup:started', { jobId: id, resultId });

    let execResult = await executor.runClaude({
      prompt,
      cwd: job.workingDirectory,
      timeout,
      jobId: id,
      resumeSessionId: parentResult.sessionId,
      onOutput: (chunk) => {
        broadcast('followup:output', { jobId: id, resultId, chunk });
      },
    });

    // Fallback: if --resume failed (session expired), retry without resume
    if (execResult.status === 'error' && parentResult.sessionId) {
      const contextPrompt = `Previous Claude response:\n\n${parentResult.fullOutput}\n\n---\n\nFollow-up request: ${prompt}`;
      execResult = await executor.runClaude({
        prompt: contextPrompt,
        cwd: job.workingDirectory,
        timeout,
        jobId: id,
        onOutput: (chunk) => {
          broadcast('followup:output', { jobId: id, resultId, chunk });
        },
      });
    }

    const followUp = await store.saveFollowUp(id, resultId, {
      status: execResult.status,
      excerpt: execResult.excerpt,
      fullOutput: execResult.fullOutput,
      sessionId: parentResult.sessionId,
      suggestedActions: execResult.suggestedActions,
    });

    broadcast('followup:completed', { jobId: id, resultId, followUp });
  });
}
