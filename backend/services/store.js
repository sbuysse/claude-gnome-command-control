import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export class Store {
  #dataDir;
  #jobsPath;
  #configPath;
  #resultsDir;
  #writeLock = Promise.resolve();

  constructor(dataDir) {
    this.#dataDir = dataDir;
    this.#jobsPath = path.join(dataDir, 'jobs.json');
    this.#configPath = path.join(dataDir, 'config.json');
    this.#resultsDir = path.join(dataDir, 'results');
  }

  async #withLock(fn) {
    const prev = this.#writeLock;
    let resolve;
    this.#writeLock = new Promise((r) => { resolve = r; });
    await prev;
    try {
      return await fn();
    } finally {
      resolve();
    }
  }

  async #readJSON(filePath) {
    const data = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(data);
  }

  async #writeJSON(filePath, data) {
    const tmp = filePath + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(data, null, 2));
    await fs.rename(tmp, filePath);
  }

  async getConfig() {
    return this.#readJSON(this.#configPath);
  }

  async getJobs() {
    return this.#readJSON(this.#jobsPath);
  }

  async getJob(id) {
    const jobs = await this.getJobs();
    const job = jobs.find((j) => j.id === id);
    if (!job) throw new Error(`Job not found: ${id}`);
    return job;
  }

  async createJob(data) {
    return this.#withLock(async () => {
      const jobs = await this.getJobs();
      const now = new Date().toISOString();
      const job = {
        id: crypto.randomUUID(),
        name: data.name,
        prompt: data.prompt,
        workingDirectory: data.workingDirectory,
        cron: data.cron,
        enabled: data.enabled ?? true,
        suggestedActions: data.suggestedActions ?? [],
        timeout: data.timeout,
        createdAt: now,
        updatedAt: now,
      };
      jobs.push(job);
      await this.#writeJSON(this.#jobsPath, jobs);
      return job;
    });
  }

  async updateJob(id, updates) {
    return this.#withLock(async () => {
      const jobs = await this.getJobs();
      const idx = jobs.findIndex((j) => j.id === id);
      if (idx === -1) throw new Error(`Job not found: ${id}`);
      const job = {
        ...jobs[idx],
        ...updates,
        id: jobs[idx].id,
        createdAt: jobs[idx].createdAt,
        updatedAt: new Date().toISOString(),
      };
      jobs[idx] = job;
      await this.#writeJSON(this.#jobsPath, jobs);
      return job;
    });
  }

  async deleteJob(id) {
    return this.#withLock(async () => {
      const jobs = await this.getJobs();
      const filtered = jobs.filter((j) => j.id !== id);
      if (filtered.length === jobs.length) throw new Error(`Job not found: ${id}`);
      await this.#writeJSON(this.#jobsPath, filtered);
    });
  }

  async #ensureResultsDir(jobId) {
    const dir = path.join(this.#resultsDir, jobId);
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  async saveResult(jobId, data) {
    return this.#withLock(async () => {
      const dir = await this.#ensureResultsDir(jobId);
      const now = new Date();
      const result = {
        id: crypto.randomUUID(),
        jobId,
        startedAt: data.startedAt ?? now.toISOString(),
        finishedAt: data.finishedAt ?? now.toISOString(),
        status: data.status,
        excerpt: data.excerpt,
        fullOutput: data.fullOutput,
        sessionId: data.sessionId ?? null,
        suggestedActions: data.suggestedActions ?? [],
        costUsd: data.costUsd ?? null,
        inputTokens: data.inputTokens ?? null,
        outputTokens: data.outputTokens ?? null,
        followUps: [],
      };
      const timestamp = now.toISOString().replace(/:/g, '-').replace(/\.\d+Z$/, '');
      const filename = `${timestamp}-${result.id}.json`;
      const filePath = path.join(dir, filename);
      await this.#writeJSON(filePath, result);

      const latestPath = path.join(dir, 'latest.json');
      try { await fs.unlink(latestPath); } catch {}
      await fs.symlink(filePath, latestPath);

      return result;
    });
  }

  async getResults(jobId, limit = 50) {
    const dir = path.join(this.#resultsDir, jobId);
    try {
      const files = await fs.readdir(dir);
      const resultFiles = files
        .filter((f) => f !== 'latest.json' && f.endsWith('.json'))
        .sort()
        .reverse()
        .slice(0, limit);
      const results = await Promise.all(
        resultFiles.map((f) => this.#readJSON(path.join(dir, f)))
      );
      return results;
    } catch {
      return [];
    }
  }

  async getResult(jobId, resultId) {
    const dir = path.join(this.#resultsDir, jobId);
    const files = await fs.readdir(dir);
    for (const f of files) {
      if (f === 'latest.json') continue;
      if (!f.endsWith('.json')) continue;
      const data = await this.#readJSON(path.join(dir, f));
      if (data.id === resultId) return data;
    }
    throw new Error(`Result not found: ${resultId}`);
  }

  async saveFollowUp(jobId, parentResultId, data) {
    return this.#withLock(async () => {
      const dir = path.join(this.#resultsDir, jobId);
      const parent = await this.getResult(jobId, parentResultId);
      const now = new Date();
      const followUp = {
        id: crypto.randomUUID(),
        jobId,
        parentResultId,
        startedAt: data.startedAt ?? now.toISOString(),
        finishedAt: data.finishedAt ?? now.toISOString(),
        status: data.status,
        excerpt: data.excerpt,
        fullOutput: data.fullOutput,
        sessionId: data.sessionId ?? null,
        suggestedActions: data.suggestedActions ?? [],
        costUsd: data.costUsd ?? null,
        inputTokens: data.inputTokens ?? null,
        outputTokens: data.outputTokens ?? null,
        followUps: [],
      };
      parent.followUps.push(followUp);

      const files = await fs.readdir(dir);
      for (const f of files) {
        if (f === 'latest.json') continue;
        if (!f.endsWith('.json')) continue;
        const filePath = path.join(dir, f);
        const d = await this.#readJSON(filePath);
        if (d.id === parentResultId) {
          await this.#writeJSON(filePath, parent);
          break;
        }
      }
      return followUp;
    });
  }

  async deleteResult(jobId, resultId) {
    return this.#withLock(async () => {
      const dir = path.join(this.#resultsDir, jobId);
      const files = await fs.readdir(dir);
      for (const f of files) {
        if (f === 'latest.json' || !f.endsWith('.json')) continue;
        const filePath = path.join(dir, f);
        const data = await this.#readJSON(filePath);
        if (data.id === resultId) {
          await fs.unlink(filePath);
          // Update latest symlink if it pointed to this file
          const latestPath = path.join(dir, 'latest.json');
          try {
            const target = await fs.readlink(latestPath);
            if (path.basename(target) === f) {
              await fs.unlink(latestPath);
              // Point to the newest remaining result
              const remaining = files
                .filter((r) => r !== f && r !== 'latest.json' && r.endsWith('.json'))
                .sort()
                .reverse();
              if (remaining.length > 0) {
                await fs.symlink(path.join(dir, remaining[0]), latestPath);
              }
            }
          } catch {}
          return;
        }
      }
      throw new Error(`Result not found: ${resultId}`);
    });
  }

  async cleanOldResults(retentionDays) {
    return this.#withLock(async () => {
      const cutoff = new Date(Date.now() - retentionDays * 86400000);
      try {
        const jobDirs = await fs.readdir(this.#resultsDir);
        for (const jobDir of jobDirs) {
          const dir = path.join(this.#resultsDir, jobDir);
          const stat = await fs.stat(dir);
          if (!stat.isDirectory()) continue;
          const files = await fs.readdir(dir);
          for (const f of files) {
            if (f === 'latest.json') continue;
            if (!f.endsWith('.json')) continue;
            const filePath = path.join(dir, f);
            const data = await this.#readJSON(filePath);
            if (new Date(data.finishedAt) < cutoff) {
              await fs.unlink(filePath);
            }
          }
          // Remove dangling latest.json symlink if its target no longer exists
          const latestPath = path.join(dir, 'latest.json');
          try {
            await fs.access(latestPath);
          } catch {
            try { await fs.unlink(latestPath); } catch {}
          }
        }
      } catch {}
    });
  }
}
