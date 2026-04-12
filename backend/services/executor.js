import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

export class Executor extends EventEmitter {
  #maxConcurrent;
  #running = 0;
  #queue = [];
  #processes = new Map(); // jobId -> { proc, startedAt, command }

  constructor({ maxConcurrent = 2 } = {}) {
    super();
    this.#maxConcurrent = maxConcurrent;
  }

  static wrapPrompt(prompt) {
    return `${prompt}\n\nEnd your response with a section '## Suggested Actions' containing a bullet list of actionable next steps, if any. If there are no actions to suggest, omit the section entirely.`;
  }

  static parseOutput(textContent) {
    const lines = textContent.split('\n');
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

  /**
   * Parse JSON output from `claude --output-format json`.
   * Returns { text, costUsd, inputTokens, outputTokens, durationApiMs, sessionId }
   * or null if the output is not valid JSON.
   */
  static parseJsonOutput(rawOutput) {
    try {
      const parsed = JSON.parse(rawOutput);
      if (typeof parsed !== 'object' || parsed === null || !('result' in parsed)) {
        return null;
      }
      return {
        text: parsed.result ?? '',
        costUsd: parsed.cost_usd ?? null,
        inputTokens: parsed.usage?.input_tokens ?? null,
        outputTokens: parsed.usage?.output_tokens ?? null,
        durationApiMs: parsed.duration_ms ?? null,
        sessionId: parsed.session_id ?? null,
      };
    } catch {
      return null;
    }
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

        if (jobId) {
          this.#processes.set(jobId, { proc, startedAt, pid: proc.pid });
        }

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
          if (jobId) this.#processes.delete(jobId);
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

          // Try to parse JSON output from claude --output-format json
          const jsonData = Executor.parseJsonOutput(output);

          let textContent;
          let costUsd = null;
          let inputTokens = null;
          let outputTokens = null;
          let durationApiMs = null;
          let sessionId = null;

          if (jsonData) {
            textContent = jsonData.text;
            costUsd = jsonData.costUsd;
            inputTokens = jsonData.inputTokens;
            outputTokens = jsonData.outputTokens;
            durationApiMs = jsonData.durationApiMs;
            sessionId = jsonData.sessionId;
          } else {
            // Fallback: treat raw output as plain text (older claude versions)
            textContent = output;
          }

          const fullOutput = status === 'error' ? `${textContent}\n\nSTDERR:\n${stderr}` : textContent;
          const parsed = Executor.parseOutput(fullOutput);

          resolve({
            startedAt,
            finishedAt,
            status,
            fullOutput: fullOutput.trim(),
            excerpt: parsed.excerpt,
            suggestedActions: parsed.suggestedActions,
            costUsd,
            inputTokens,
            outputTokens,
            durationApiMs,
            sessionId,
          });
        });

        proc.on('error', (err) => {
          clearTimeout(timer);
          this.#running--;
          if (jobId) this.#processes.delete(jobId);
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

  getRunning() {
    const result = [];
    for (const [jobId, info] of this.#processes) {
      result.push({ jobId, pid: info.pid, startedAt: info.startedAt });
    }
    return result;
  }

  kill(jobId) {
    const info = this.#processes.get(jobId);
    if (!info) return false;
    info.proc.kill('SIGTERM');
    return true;
  }

  runClaude({ prompt, cwd, timeout, jobId, onOutput }) {
    const args = ['--print', '-p', Executor.wrapPrompt(prompt), '--output-format', 'json'];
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
