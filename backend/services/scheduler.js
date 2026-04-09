import cron from 'node-cron';

export class Scheduler {
  #tasks = new Map();

  static isValidCron(expression) {
    return cron.validate(expression);
  }

  register(jobId, cronExpression, callback) {
    this.unregister(jobId);
    const task = cron.schedule(cronExpression, callback, { scheduled: true });
    this.#tasks.set(jobId, task);
  }

  unregister(jobId) {
    const task = this.#tasks.get(jobId);
    if (task) {
      task.stop();
      this.#tasks.delete(jobId);
    }
  }

  isRegistered(jobId) {
    return this.#tasks.has(jobId);
  }

  stopAll() {
    for (const [id, task] of this.#tasks) {
      task.stop();
    }
    this.#tasks.clear();
  }
}
