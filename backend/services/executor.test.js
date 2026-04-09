import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Executor } from './executor.js';

describe('Executor', () => {
  describe('parseOutput', () => {
    it('extracts excerpt from first line', () => {
      const output = 'All systems operational.\nMore details here.';
      const result = Executor.parseOutput(output);
      assert.equal(result.excerpt, 'All systems operational.');
    });

    it('truncates excerpt to 200 chars', () => {
      const longLine = 'A'.repeat(300);
      const result = Executor.parseOutput(longLine);
      assert.equal(result.excerpt.length, 200);
    });

    it('extracts suggested actions from markdown section', () => {
      const output = [
        'Everything looks good.',
        '',
        '## Suggested Actions',
        '- Renew SSL certificate',
        '- Update dependencies',
        '',
        'Some trailing text',
      ].join('\n');
      const result = Executor.parseOutput(output);
      assert.deepEqual(result.suggestedActions, [
        'Renew SSL certificate',
        'Update dependencies',
      ]);
    });

    it('returns empty actions when no section present', () => {
      const result = Executor.parseOutput('Just a simple response.');
      assert.deepEqual(result.suggestedActions, []);
    });
  });

  describe('prompt wrapping', () => {
    it('appends suggested actions instruction', () => {
      const wrapped = Executor.wrapPrompt('Check the server');
      assert.ok(wrapped.includes('Check the server'));
      assert.ok(wrapped.includes('## Suggested Actions'));
    });
  });

  describe('run', () => {
    it('executes a command and returns a result', async () => {
      const executor = new Executor({ maxConcurrent: 2 });
      const result = await executor.run({
        command: 'echo',
        args: ['hello world'],
        cwd: '/tmp',
        timeout: 5000,
      });
      assert.equal(result.status, 'success');
      assert.ok(result.fullOutput.includes('hello'));
    });

    it('respects concurrency limit', async () => {
      const executor = new Executor({ maxConcurrent: 1 });
      const p1 = executor.run({ command: 'sleep', args: ['0.3'], cwd: '/tmp', timeout: 5000 });
      const p2 = executor.run({ command: 'sleep', args: ['0.3'], cwd: '/tmp', timeout: 5000 });
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(r1.status, 'success');
      assert.equal(r2.status, 'success');
    });

    it('handles timeout', async () => {
      const executor = new Executor({ maxConcurrent: 2 });
      const result = await executor.run({
        command: 'sleep',
        args: ['10'],
        cwd: '/tmp',
        timeout: 200,
      });
      assert.equal(result.status, 'timeout');
    });
  });
});
