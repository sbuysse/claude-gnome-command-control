import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Store } from './store.js';

describe('Store', () => {
  let tmpDir;
  let store;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-test-'));
    await fs.writeFile(path.join(tmpDir, 'config.json'), JSON.stringify({
      port: 7777,
      maxConcurrent: 2,
      retentionDays: 30,
      defaultTimeout: 300000,
      pollInterval: 30000,
    }));
    await fs.writeFile(path.join(tmpDir, 'jobs.json'), '[]');
    await fs.mkdir(path.join(tmpDir, 'results'), { recursive: true });
    store = new Store(tmpDir);
  });

  after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  describe('config', () => {
    it('loads config from disk', async () => {
      const config = await store.getConfig();
      assert.equal(config.port, 7777);
      assert.equal(config.maxConcurrent, 2);
    });
  });

  describe('jobs', () => {
    it('starts with empty job list', async () => {
      const jobs = await store.getJobs();
      assert.deepEqual(jobs, []);
    });

    it('creates a job with generated id and timestamps', async () => {
      const job = await store.createJob({
        name: 'Test Job',
        prompt: 'say hello',
        workingDirectory: '/tmp',
        cron: '* * * * *',
        enabled: true,
        suggestedActions: [],
      });
      assert.ok(job.id);
      assert.equal(job.name, 'Test Job');
      assert.ok(job.createdAt);
      assert.ok(job.updatedAt);
    });

    it('lists created jobs', async () => {
      const jobs = await store.getJobs();
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0].name, 'Test Job');
    });

    it('updates a job', async () => {
      const jobs = await store.getJobs();
      const updated = await store.updateJob(jobs[0].id, { name: 'Updated Job' });
      assert.equal(updated.name, 'Updated Job');
      assert.equal(updated.prompt, 'say hello');
    });

    it('deletes a job', async () => {
      const jobs = await store.getJobs();
      await store.deleteJob(jobs[0].id);
      const after = await store.getJobs();
      assert.equal(after.length, 0);
    });
  });

  describe('results', () => {
    let jobId;

    before(async () => {
      const job = await store.createJob({
        name: 'Result Test',
        prompt: 'test',
        workingDirectory: '/tmp',
        cron: '* * * * *',
        enabled: true,
        suggestedActions: [],
      });
      jobId = job.id;
    });

    it('saves and retrieves a result', async () => {
      const result = await store.saveResult(jobId, {
        status: 'success',
        excerpt: 'All good',
        fullOutput: 'Everything is fine.',
        sessionId: 'sess-123',
        suggestedActions: ['Fix it'],
      });
      assert.ok(result.id);
      assert.equal(result.jobId, jobId);
      assert.equal(result.status, 'success');
      assert.ok(result.startedAt);
      assert.ok(result.finishedAt);

      const retrieved = await store.getResult(jobId, result.id);
      assert.equal(retrieved.id, result.id);
      assert.equal(retrieved.excerpt, 'All good');
    });

    it('lists results for a job', async () => {
      const results = await store.getResults(jobId);
      assert.equal(results.length, 1);
    });

    it('saves a follow-up result', async () => {
      const results = await store.getResults(jobId);
      const parentId = results[0].id;
      const followUp = await store.saveFollowUp(jobId, parentId, {
        status: 'success',
        excerpt: 'Follow-up done',
        fullOutput: 'Applied the fix.',
        sessionId: 'sess-123',
        suggestedActions: [],
      });
      assert.equal(followUp.parentResultId, parentId);

      const parent = await store.getResult(jobId, parentId);
      assert.equal(parent.followUps.length, 1);
      assert.equal(parent.followUps[0].id, followUp.id);
    });
  });
});
