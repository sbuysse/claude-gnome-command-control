import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

export class Executor extends EventEmitter {
  #maxConcurrent;
  #running = 0;
  #queue = [];

  constructor({ maxConcurrent = 2 } = {}) {
    super();
    this.#maxConcurrent = maxConcurrent;
  }

  static wrapPrompt(prompt) {
    return `${prompt}\n\nEnd your response with a section '## Suggested Actions' containing a bullet list of actionable next steps, if any. If there are no actions to suggest, omit the section entirely.`;
  }

  static parseOutput(output) {
    const lines = output.split('\n');
    const firstLine = lines.find((l) => l.trim().length > 0) ?? '';
    const excerpt = firstLine.length > 200 ? firstLine.slice(0, 200) : firstLine;

    const suggestedActions = [];
    const sectionIdx = lines.findIndex((l) => /^##\s+Suggested Actions/i.test(l));
    if (sectionIdx !== -1) {
      for (let i = sectionIdx + 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line.startsWith('## ')) break;
        const match = line.match(/^[-*]\s+(.+)/);
        if (match) suggestedActions.push(match[1].trim());
      }
    }

    return { excerpt, suggestedActions };
  }

  run({ command, args, cwd, timeout, jobId, onOutput }) {
    return new Promise((resolve) => {
      const task = () => {
        this.#running++;
        const startedAt = new Date().toISOString();
        let output = '';
        let stderr = '';
        let timedOut = false;

        const proc = spawn(command, args, {
          cwd,
          env: { ...process.env },
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        const timer = setTimeout(() => {
          timedOut = true;
          proc.kill('SIGTERM');
        }, timeout);

        proc.stdout.on('data', (chunk) => {
          const text = chunk.toString();
          output += text;
          if (onOutput) onOutput(text);
          if (jobId) this.emit('output', { jobId, chunk: text });
        });

        proc.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });

        proc.on('close', (code) => {
          clearTimeout(timer);
          this.#running--;
          this.#drain();

          const finishedAt = new Date().toISOString();
          let status;
          if (timedOut) {
            status = 'timeout';
          } else if (code !== 0) {
            status = 'error';
          } else {
            status = 'success';
          }

          const fullOutput = status === 'error' ? `${output}\n\nSTDERR:\n${stderr}` : output;
          const parsed = Executor.parseOutput(fullOutput);

          resolve({
            startedAt,
            finishedAt,
            status,
            fullOutput: fullOutput.trim(),
            excerpt: parsed.excerpt,
            suggestedActions: parsed.suggestedActions,
          });
        });

        proc.on('error', (err) => {
          clearTimeout(timer);
          this.#running--;
          this.#drain();

          resolve({
            startedAt,
            finishedAt: new Date().toISOString(),
            status: 'error',
            fullOutput: `Process error: ${err.message}`,
            excerpt: `Process error: ${err.message}`,
            suggestedActions: [],
          });
        });
      };

      if (this.#running < this.#maxConcurrent) {
        task();
      } else {
        this.#queue.push(task);
      }
    });
  }

  #drain() {
    while (this.#queue.length > 0 && this.#running < this.#maxConcurrent) {
      const next = this.#queue.shift();
      next();
    }
  }

  runClaude({ prompt, cwd, timeout, jobId, onOutput, resumeSessionId }) {
    const args = ['--print', '-p', Executor.wrapPrompt(prompt), '--output-format', 'text'];
    if (resumeSessionId) {
      args.push('--resume', resumeSessionId);
    }
    return this.run({
      command: 'claude',
      args,
      cwd,
      timeout,
      jobId,
      onOutput,
    });
  }
}
