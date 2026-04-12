import fs from 'node:fs/promises';
import path from 'node:path';

export function searchRoute(fastify, { store }) {
  fastify.get('/api/search', async (req, reply) => {
    const q = req.query.q;
    if (!q || q.trim().length === 0) {
      return reply.status(400).send({ error: 'Query parameter "q" is required' });
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
    const query = q.trim().toLowerCase();

    const jobs = await store.getJobs();
    const jobMap = Object.fromEntries(jobs.map((j) => [j.id, j]));

    const resultsDir = path.join(
      process.env.CC_DATA_DIR ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../data'),
      'results'
    );

    const matches = [];

    let jobDirs;
    try {
      jobDirs = await fs.readdir(resultsDir);
    } catch {
      return [];
    }

    for (const jobId of jobDirs) {
      if (matches.length >= limit) break;

      const dir = path.join(resultsDir, jobId);
      let stat;
      try {
        stat = await fs.stat(dir);
      } catch {
        continue;
      }
      if (!stat.isDirectory()) continue;

      let files;
      try {
        files = await fs.readdir(dir);
      } catch {
        continue;
      }

      const resultFiles = files
        .filter((f) => f !== 'latest.json' && f.endsWith('.json'))
        .sort()
        .reverse();

      for (const f of resultFiles) {
        if (matches.length >= limit) break;

        let data;
        try {
          const raw = await fs.readFile(path.join(dir, f), 'utf-8');
          data = JSON.parse(raw);
        } catch {
          continue;
        }

        const fullOutput = data.fullOutput ?? '';
        const idx = fullOutput.toLowerCase().indexOf(query);
        if (idx === -1) continue;

        // Build a ~100-char snippet around the match
        const snippetStart = Math.max(0, idx - 40);
        const snippetEnd = Math.min(fullOutput.length, idx + query.length + 60);
        let matchSnippet = fullOutput.slice(snippetStart, snippetEnd);
        if (snippetStart > 0) matchSnippet = '...' + matchSnippet;
        if (snippetEnd < fullOutput.length) matchSnippet = matchSnippet + '...';

        matches.push({
          jobId,
          resultId: data.id,
          jobName: jobMap[jobId]?.name ?? 'Unknown',
          excerpt: data.excerpt ?? '',
          finishedAt: data.finishedAt ?? null,
          matchSnippet,
        });
      }
    }

    return matches;
  });
}
