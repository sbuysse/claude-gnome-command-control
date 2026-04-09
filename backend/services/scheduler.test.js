import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Scheduler } from './scheduler.js';

describe('Scheduler', () => {
  it('registers and unregisters a cron job', () => {
    let called = false;
    const scheduler = new Scheduler();
    scheduler.register('test-job', '* * * * *', () => { called = true; });
    assert.ok(scheduler.isRegistered('test-job'));
    scheduler.unregister('test-job');
    assert.ok(!scheduler.isRegistered('test-job'));
  });

  it('does not double-register', () => {
    const scheduler = new Scheduler();
    scheduler.register('test-job', '* * * * *', () => {});
    scheduler.register('test-job', '*/5 * * * *', () => {});
    assert.ok(scheduler.isRegistered('test-job'));
    scheduler.unregister('test-job');
  });

  it('validates cron expression', () => {
    const scheduler = new Scheduler();
    assert.ok(Scheduler.isValidCron('0 9 * * 1-5'));
    assert.ok(Scheduler.isValidCron('*/5 * * * *'));
    assert.ok(!Scheduler.isValidCron('not a cron'));
    assert.ok(!Scheduler.isValidCron(''));
  });

  it('stops all jobs', () => {
    const scheduler = new Scheduler();
    scheduler.register('a', '* * * * *', () => {});
    scheduler.register('b', '* * * * *', () => {});
    scheduler.stopAll();
    assert.ok(!scheduler.isRegistered('a'));
    assert.ok(!scheduler.isRegistered('b'));
  });
});
