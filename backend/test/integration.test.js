import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('Integration: Backend API', () => {
  let serverProc;
  let tmpDataDir;
  const PORT = 17777; // avoid conflict with real instance

  before(async () => {
    // Create temp data dir
    tmpDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-int-'));
    await fs.writeFile(path.join(tmpDataDir, 'config.json'), JSON.stringify({
      port: PORT, maxConcurrent: 2, retentionDays: 30, defaultTimeout: 5000, pollInterval: 30000,
    }));
    await fs.writeFile(path.join(tmpDataDir, 'jobs.json'), '[]');
    await fs.mkdir(path.join(tmpDataDir, 'results'));

    // Start server with temp data dir via CC_DATA_DIR env var
    serverProc = spawn('node', ['backend/server.js'], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PORT: String(PORT), CC_DATA_DIR: tmpDataDir },
      stdio: 'pipe',
    });

    // Wait for server to start
    await new Promise((resolve) => {
      serverProc.stdout.on('data', (d) => {
        if (d.toString().includes('running')) resolve();
      });
      setTimeout(resolve, 3000);
    });
  });

  after(async () => {
    serverProc?.kill();
    await fs.rm(tmpDataDir, { recursive: true, force: true });
  });

  const api = async (method, path, body) => {
    const opts = { method, headers: {} };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(`http://127.0.0.1:${PORT}${path}`, opts);
    if (res.status === 204) return null;
    return res.json();
  };

  it('GET /api/status returns ok', async () => {
    const data = await api('GET', '/api/status');
    assert.equal(data.status, 'ok');
    assert.ok(Array.isArray(data.jobs));
  });

  it('creates, lists, updates, and deletes a job', async () => {
    // Create
    const job = await api('POST', '/api/jobs', {
      name: 'Test',
      prompt: 'echo test',
      workingDirectory: '/tmp',
      cron: '0 9 * * *',
      enabled: true,
      suggestedActions: [],
    });
    assert.ok(job.id);
    assert.equal(job.name, 'Test');

    // List
    const jobs = await api('GET', '/api/jobs');
    assert.equal(jobs.length, 1);

    // Update
    const updated = await api('PUT', `/api/jobs/${job.id}`, { name: 'Updated' });
    assert.equal(updated.name, 'Updated');

    // Delete
    await api('DELETE', `/api/jobs/${job.id}`);
    const after = await api('GET', '/api/jobs');
    assert.equal(after.length, 0);
  });

  it('GET / serves the dashboard HTML', async () => {
    const res = await fetch(`http://127.0.0.1:${PORT}/`);
    const html = await res.text();
    assert.ok(html.includes('Command & Control'));
  });
});
