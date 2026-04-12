import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';
import Fastify from 'fastify';
import fastifyWebSocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { Store } from './services/store.js';
import { Executor } from './services/executor.js';
import { Scheduler } from './services/scheduler.js';
import { jobsRoutes } from './routes/jobs.js';
import { resultsRoutes } from './routes/results.js';
import { statusRoute } from './routes/status.js';
import { searchRoute } from './routes/search.js';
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

// Desktop notification helper
function sendNotification(title, body) {
  const safeTitle = title.replace(/'/g, "'\\''");
  const safeBody = body.replace(/'/g, "'\\''");
  exec(`notify-send --urgency=critical '${safeTitle}' '${safeBody}'`, (err) => {
    if (err) fastify.log.warn({ err }, 'Failed to send desktop notification');
  });
}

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
    costUsd: execResult.costUsd ?? null,
    inputTokens: execResult.inputTokens ?? null,
    outputTokens: execResult.outputTokens ?? null,
  });

  broadcast('job:completed', {
    jobId,
    status: result.status,
    excerpt: result.excerpt,
    resultId: result.id,
  });

  // Desktop notification for failures
  if (execResult.status === 'error') {
    const excerptText = (execResult.excerpt ?? '').slice(0, 200);
    sendNotification(
      `Command & Control \u2014 ${job.name}`,
      `Job failed: ${excerptText}`
    );
  } else if (execResult.status === 'timeout') {
    const jobTimeout = job.timeout ?? config.defaultTimeout;
    sendNotification(
      `Command & Control \u2014 ${job.name}`,
      `Job timed out after ${jobTimeout / 1000}s`
    );
  }
}

// Register routes
wsRoute(fastify);
jobsRoutes(fastify, { store, scheduler, executor, runJob });
resultsRoutes(fastify, { store, executor });
statusRoute(fastify, { store, executor });
searchRoute(fastify, { store });

// Register cron jobs for all enabled jobs
const jobs = await store.getJobs();
for (const job of jobs) {
  if (job.enabled) {
    scheduler.register(job.id, job.cron, () => runJob(job.id));
  }
}

// Startup check: alert for enabled jobs that appear to have missed runs
for (const job of jobs) {
  if (!job.enabled) continue;

  const results = await store.getResults(job.id, 1);
  const lastResult = results[0] ?? null;

  // If the job has never run and was created more than one cron cycle ago, notify
  if (!lastResult) {
    const nextRun = Scheduler.nextCronOccurrence(job.cron);
    if (nextRun) {
      const nextRunDate = new Date(nextRun);
      const createdDate = new Date(job.createdAt);
      // If the next cron tick is further in the future than one full cycle from creation,
      // it means at least one tick has passed since the job was created
      const now = new Date();
      const msUntilNext = nextRunDate.getTime() - now.getTime();
      const msSinceCreated = now.getTime() - createdDate.getTime();

      // If the job has existed longer than the time until next run, it missed at least one tick
      if (msSinceCreated > msUntilNext) {
        sendNotification(
          `Command & Control \u2014 ${job.name}`,
          `Job has never run but appears to have missed scheduled executions`
        );
      }
    }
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
