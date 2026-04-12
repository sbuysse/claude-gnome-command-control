import cron from 'node-cron';

export class Scheduler {
  #tasks = new Map();

  static isValidCron(expression) {
    return cron.validate(expression);
  }

  /**
   * Parse a single cron field into a sorted array of matching integer values.
   * Supports: wildcards, step intervals, comma lists, and ranges (M-N).
   */
  static #parseCronField(field, min, max) {
    const values = new Set();

    for (const part of field.split(',')) {
      // */N or plain *
      if (part.startsWith('*')) {
        const step = part.includes('/') ? parseInt(part.split('/')[1], 10) : 1;
        for (let i = min; i <= max; i += step) values.add(i);
        continue;
      }

      // Range with optional step: M-N/S
      if (part.includes('-')) {
        const [rangePart, stepStr] = part.split('/');
        const [startStr, endStr] = rangePart.split('-');
        const start = parseInt(startStr, 10);
        const end = parseInt(endStr, 10);
        const step = stepStr ? parseInt(stepStr, 10) : 1;
        for (let i = start; i <= end; i += step) values.add(i);
        continue;
      }

      // N/S  (start at N, step by S through the full range)
      if (part.includes('/')) {
        const [startStr, stepStr] = part.split('/');
        const start = parseInt(startStr, 10);
        const step = parseInt(stepStr, 10);
        for (let i = start; i <= max; i += step) values.add(i);
        continue;
      }

      // Plain number
      values.add(parseInt(part, 10));
    }

    return [...values].sort((a, b) => a - b);
  }

  /**
   * Compute the next fire time for a standard 5-field cron expression
   * (minute hour dom month dow) relative to now.
   * Returns an ISO-8601 string, or null if no match within 366 days.
   *
   * dow: 0 = Sunday, 7 = Sunday (both accepted, normalised to 0).
   */
  static nextCronOccurrence(cronExpr) {
    const parts = cronExpr.trim().split(/\s+/);
    if (parts.length !== 5) return null;

    const [minField, hourField, domField, monthField, dowField] = parts;

    const minutes = Scheduler.#parseCronField(minField, 0, 59);
    const hours = Scheduler.#parseCronField(hourField, 0, 23);
    const doms = Scheduler.#parseCronField(domField, 1, 31);
    const months = Scheduler.#parseCronField(monthField, 1, 12);
    let dows = Scheduler.#parseCronField(dowField, 0, 7);
    // Normalise dow 7 → 0 (both mean Sunday)
    if (dows.includes(7)) {
      dows = [...new Set(dows.map((d) => (d === 7 ? 0 : d)))].sort((a, b) => a - b);
    }

    const domIsWild = domField === '*' || domField === '*/1';
    const dowIsWild = dowField === '*' || dowField === '*/1';

    const now = new Date();
    // Start scanning from the next whole minute
    const candidate = new Date(now);
    candidate.setSeconds(0, 0);
    candidate.setMinutes(candidate.getMinutes() + 1);

    const limit = new Date(now);
    limit.setDate(limit.getDate() + 366);

    while (candidate <= limit) {
      const mo = candidate.getMonth() + 1; // 1-12
      if (!months.includes(mo)) {
        // Jump to first day of next month
        candidate.setMonth(candidate.getMonth() + 1, 1);
        candidate.setHours(0, 0, 0, 0);
        continue;
      }

      const dom = candidate.getDate();
      const dow = candidate.getDay(); // 0=Sun

      // DOM/DOW matching: when both are restricted, match if *either* hits
      // (traditional cron behaviour). When only one is restricted, it must match.
      const domMatch = doms.includes(dom);
      const dowMatch = dows.includes(dow);

      let dayOk;
      if (domIsWild && dowIsWild) {
        dayOk = true;
      } else if (domIsWild) {
        dayOk = dowMatch;
      } else if (dowIsWild) {
        dayOk = domMatch;
      } else {
        // Both restricted → union (either matches)
        dayOk = domMatch || dowMatch;
      }

      if (!dayOk) {
        // Skip to next day
        candidate.setDate(candidate.getDate() + 1);
        candidate.setHours(0, 0, 0, 0);
        continue;
      }

      const hr = candidate.getHours();
      if (!hours.includes(hr)) {
        // Jump to next matching hour on this day (or next day)
        const nextHr = hours.find((h) => h > hr);
        if (nextHr !== undefined) {
          candidate.setHours(nextHr, 0, 0, 0);
          // Reset to first matching minute
          candidate.setMinutes(minutes[0]);
        } else {
          candidate.setDate(candidate.getDate() + 1);
          candidate.setHours(0, 0, 0, 0);
        }
        continue;
      }

      const mn = candidate.getMinutes();
      if (!minutes.includes(mn)) {
        const nextMn = minutes.find((m) => m > mn);
        if (nextMn !== undefined) {
          candidate.setMinutes(nextMn);
        } else {
          // No more minutes this hour — advance hour
          candidate.setHours(candidate.getHours() + 1, 0, 0, 0);
        }
        continue;
      }

      // All fields match
      return candidate.toISOString();
    }

    return null;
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
