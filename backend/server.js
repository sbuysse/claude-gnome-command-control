import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyWebSocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { Store } from './services/store.js';
import { Executor } from './services/executor.js';
import { Scheduler } from './services/scheduler.js';
import { jobsRoutes } from './routes/jobs.js';
import { resultsRoutes } from './routes/results.js';
import { statusRoute } from './routes/status.js';
import { wsRoute, broadcast } from './routes/ws.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const dataDir = process.env.CC_DATA_DIR ?? path.join(projectRoot, 'data');
const dashboardDir = path.join(projectRoot, 'dashboard');

const store = new Store(dataDir);
const config = await store.getConfig();
const executor = new Executor({ maxConcurrent: config.maxConcurrent });
const scheduler = new Scheduler();

const fastify = Fastify({ logger: true });

await fastify.register(fastifyWebSocket);
await fastify.register(fastifyStatic, {
  root: dashboardDir,
  prefix: '/',
});

// Wire up executor output events to WebSocket broadcast
executor.on('output', ({ jobId, chunk }) => {
  broadcast('job:output', { jobId, chunk });
});

// Core function: run a job by ID
async function runJob(jobId) {
  let job;
  try {
    job = await store.getJob(jobId);
  } catch {
    return;
  }

  broadcast('job:started', { jobId, timestamp: new Date().toISOString() });

  const timeout = job.timeout ?? config.defaultTimeout;
  const execResult = await executor.runClaude({
    prompt: job.prompt,
    cwd: job.workingDirectory,
    timeout,
    jobId,
  });

  const result = await store.saveResult(jobId, {
    status: execResult.status,
    excerpt: execResult.excerpt,
    fullOutput: execResult.fullOutput,
    sessionId: execResult.sessionId ?? null,
    suggestedActions: execResult.suggestedActions,
    startedAt: execResult.startedAt,
    finishedAt: execResult.finishedAt,
  });

  broadcast('job:completed', {
    jobId,
    status: result.status,
    excerpt: result.excerpt,
    resultId: result.id,
  });
}

// Register routes
wsRoute(fastify);
jobsRoutes(fastify, { store, scheduler, executor, runJob });
resultsRoutes(fastify, { store, executor });
statusRoute(fastify, { store });

// Register cron jobs for all enabled jobs
const jobs = await store.getJobs();
for (const job of jobs) {
  if (job.enabled) {
    scheduler.register(job.id, job.cron, () => runJob(job.id));
  }
}

// Clean old results on startup
await store.cleanOldResults(config.retentionDays);

// Daily cleanup
const ONE_DAY = 86400000;
setInterval(() => store.cleanOldResults(config.retentionDays), ONE_DAY);

// Start server
const port = parseInt(process.env.PORT) || config.port;
await fastify.listen({ port, host: '127.0.0.1' });
console.log(`Command & Control backend running on http://127.0.0.1:${port}`);

// Graceful shutdown
function shutdown() {
  scheduler.stopAll();
  fastify.close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
