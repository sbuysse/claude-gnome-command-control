// --- API Client ---
async function apiFetch(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`API ${res.status}: ${res.statusText}`);
  if (res.status === 204) return;
  return res.json();
}

const API = {
  async getJobs() {
    return apiFetch('/api/jobs');
  },
  async createJob(data) {
    return apiFetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  },
  async updateJob(id, data) {
    return apiFetch(`/api/jobs/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  },
  async deleteJob(id) {
    await apiFetch(`/api/jobs/${id}`, { method: 'DELETE' });
  },
  async runJob(id) {
    return apiFetch(`/api/jobs/${id}/run`, { method: 'POST' });
  },
  async getResults(jobId, limit = 50) {
    return apiFetch(`/api/jobs/${jobId}/results?limit=${limit}`);
  },
  async getResult(jobId, resultId) {
    return apiFetch(`/api/jobs/${jobId}/results/${resultId}`);
  },
  async deleteResult(jobId, resultId) {
    await apiFetch(`/api/jobs/${jobId}/results/${resultId}`, { method: 'DELETE' });
  },
  async getProcesses() {
    return apiFetch('/api/processes');
  },
  async killProcess(jobId) {
    return apiFetch(`/api/processes/${jobId}/kill`, { method: 'POST' });
  },
  async getStatus() {
    return apiFetch('/api/status');
  },
  async runFollowUp(jobId, resultId, prompt) {
    return apiFetch(`/api/jobs/${jobId}/results/${resultId}/followup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
  },
  async search(query) {
    return apiFetch(`/api/search?q=${encodeURIComponent(query)}`);
  },
};

// --- WebSocket ---
let ws;
let wsRetryDelay = 1000;
const wsListeners = new Map();

function connectWS() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}/ws`);
  ws.onopen = () => { wsRetryDelay = 1000; };
  ws.onmessage = (evt) => {
    const { event, data } = JSON.parse(evt.data);
    const listeners = wsListeners.get(event) ?? [];
    listeners.forEach((fn) => fn(data));
  };
  ws.onclose = () => {
    setTimeout(connectWS, wsRetryDelay);
    wsRetryDelay = Math.min(wsRetryDelay * 2, 30000);
  };
}

function onWS(event, fn) {
  if (!wsListeners.has(event)) wsListeners.set(event, []);
  wsListeners.get(event).push(fn);
  return () => {
    const arr = wsListeners.get(event);
    const idx = arr.indexOf(fn);
    if (idx !== -1) arr.splice(idx, 1);
  };
}

connectWS();

// --- Theme Toggle ---
const THEME_KEY = 'cc-theme';
const themeCycle = [null, 'dark', 'light']; // null = system/auto
const themeLabels = { null: 'Auto', dark: 'Dark', light: 'Light' };

function applyTheme(theme) {
  if (theme) {
    document.documentElement.setAttribute('data-theme', theme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = themeLabels[theme] ?? 'Auto';
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const theme = saved === 'dark' || saved === 'light' ? saved : null;
  applyTheme(theme);

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || null;
    const idx = themeCycle.indexOf(current);
    const next = themeCycle[(idx + 1) % themeCycle.length];
    applyTheme(next);
    if (next) {
      localStorage.setItem(THEME_KEY, next);
    } else {
      localStorage.removeItem(THEME_KEY);
    }
  });
}

// --- Search ---
function initSearch() {
  const input = document.getElementById('search-input');
  if (!input) return;

  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    const query = input.value.trim();
    if (!query) return;
    await renderSearchResults(query);
  });
}

async function renderSearchResults(query) {
  const app = document.getElementById('app');

  // Update nav active state (deactivate all)
  document.querySelectorAll('.nav-link').forEach((link) => link.classList.remove('active'));

  app.innerHTML = `
    <a href="#/" class="back-link">&larr; Back to Jobs</a>
    <div class="search-results">
      <h2>Search: "${escapeHtml(query)}"</h2>
      <p style="color:var(--text-muted)">Searching...</p>
    </div>
  `;

  try {
    const results = await API.search(query);

    if (results.length === 0) {
      app.querySelector('.search-results').innerHTML = `
        <h2>Search: "${escapeHtml(query)}"</h2>
        <p style="color:var(--text-muted)">No results found.</p>
      `;
      return;
    }

    app.querySelector('.search-results').innerHTML = `
      <h2>Search: "${escapeHtml(query)}" (${results.length} results)</h2>
      ${results.map((r) => `
        <div class="search-result-card" data-navigate-job="${r.jobId}">
          <div class="search-result-header">
            <span class="job-name">${escapeHtml(r.jobName)}</span>
            <span class="result-date">${r.finishedAt ? new Date(r.finishedAt).toLocaleString() : ''}</span>
          </div>
          <div class="search-result-snippet">${
            r.matchSnippet
              ? r.matchSnippet.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                  .replace(/\*\*(.+?)\*\*/g, '<mark>$1</mark>')
              : escapeHtml(r.excerpt ?? '')
          }</div>
        </div>
      `).join('')}
    `;

    app.querySelectorAll('[data-navigate-job]').forEach((el) => {
      el.addEventListener('click', () => {
        navigate(`#/job/${el.dataset.navigateJob}/results`);
      });
    });
  } catch (err) {
    app.querySelector('.search-results').innerHTML = `
      <h2>Search: "${escapeHtml(query)}"</h2>
      <p style="color:var(--error)">Search failed: ${escapeHtml(err.message)}</p>
    `;
  }
}

// --- Simple Markdown Rendering ---
function renderMarkdown(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>)/gs, '<ul>$1</ul>')
    .replace(/\n\n/g, '<br><br>')
    .replace(/\n/g, '<br>');
}

// --- Status Label ---
function statusLabel(status) {
  const labels = { success: 'Success', error: 'Error', timeout: 'Timeout', none: 'Idle', running: 'Running' };
  return labels[status] ?? status;
}

// --- Helpers ---
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

function formatTime(h, m) {
  const hour = h === 0 ? 12 : h > 12 ? h - 12 : h;
  const ampm = h < 12 ? 'AM' : 'PM';
  return `${hour}:${String(m).padStart(2, '0')} ${ampm}`;
}

function parseDow(dow) {
  const days = new Set();
  for (const part of dow.split(',')) {
    if (part.includes('-')) {
      const [s, e] = part.split('-').map(Number);
      if (isNaN(s) || isNaN(e)) return null;
      for (let i = s; i <= e; i++) days.add(i);
    } else {
      const d = Number(part);
      if (isNaN(d)) return null;
      days.add(d);
    }
  }
  return [...days];
}

// --- Relative Time ---
function formatRelativeTime(isoDate) {
  if (!isoDate) return '';
  const diff = new Date(isoDate).getTime() - Date.now();
  if (diff < 0) return 'now';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '<1m';
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `in ${hours}h ${remMins}m` : `in ${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `in ${days}d ${remHours}h` : `in ${days}d`;
}

// --- Duration Formatter ---
function formatDuration(startedAt) {
  const elapsed = Math.round((Date.now() - new Date(startedAt).getTime()) / 1000);
  if (elapsed < 60) return `${elapsed}s`;
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

// --- Token Count Formatter ---
function formatTokens(count) {
  if (count == null) return '';
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k`;
  return String(count);
}

// --- Cost Formatter ---
function formatCost(result) {
  if (result.costUsd == null) return '';
  const cost = `$${result.costUsd.toFixed(4)}`;
  const tokens = [];
  if (result.inputTokens != null) tokens.push(`${formatTokens(result.inputTokens)} in`);
  if (result.outputTokens != null) tokens.push(`${formatTokens(result.outputTokens)} out`);
  return tokens.length > 0 ? `${cost} · ${tokens.join(' / ')}` : cost;
}

// --- Export Result ---
function exportResult(jobName, result) {
  const date = result.finishedAt
    ? new Date(result.finishedAt).toISOString().slice(0, 10)
    : 'unknown';
  const safeName = (jobName ?? 'result').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `${safeName}_${date}.md`;
  const blob = new Blob([result.fullOutput ?? ''], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// --- Duration Chart ---
function renderDurationChart(results) {
  // Take last 20, reverse to oldest-first
  const items = results.slice(0, 20).reverse();
  if (items.length < 2) return '';

  const durations = items.map((r) => {
    if (!r.startedAt || !r.finishedAt) return null;
    return (new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime()) / 1000;
  });

  const validItems = items.filter((_, i) => durations[i] != null);
  const validDurations = durations.filter((d) => d != null);

  if (validDurations.length < 2) return '';

  const maxDur = Math.max(...validDurations);
  const minDur = Math.min(...validDurations);
  const range = maxDur - minDur || 1;

  const svgWidth = 600;
  const svgHeight = 80;
  const padX = 20;
  const padY = 10;
  const plotW = svgWidth - padX * 2;
  const plotH = svgHeight - padY * 2;

  const points = validDurations.map((d, i) => {
    const x = padX + (i / (validDurations.length - 1)) * plotW;
    const y = padY + plotH - ((d - minDur) / range) * plotH;
    return { x, y, dur: d, status: validItems[i].status };
  });

  const polyline = points.map((p) => `${p.x},${p.y}`).join(' ');

  const statusColor = (status) => {
    if (status === 'success') return 'var(--success)';
    if (status === 'error') return 'var(--error)';
    if (status === 'timeout') return 'var(--warning)';
    return 'var(--text-muted)';
  };

  const dots = points.map((p) => `
    <circle cx="${p.x}" cy="${p.y}" r="3.5" fill="${statusColor(p.status)}" stroke="var(--bg-surface)" stroke-width="1.5">
      <title>${p.dur.toFixed(1)}s (${p.status})</title>
    </circle>
  `).join('');

  return `
    <div class="duration-chart">
      <div class="duration-chart-title">Duration trend (last ${validDurations.length} runs)</div>
      <svg viewBox="0 0 ${svgWidth} ${svgHeight}" preserveAspectRatio="none">
        <polyline points="${polyline}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" opacity="0.5"/>
        ${dots}
      </svg>
    </div>
  `;
}

// --- Sparkline ---
function renderSparkline(results) {
  if (!results || results.length === 0) return '<span class="sparkline"></span>';
  const dots = results
    .slice(0, 10)
    .reverse()
    .map((r) => `<span class="spark-dot ${r.status}" title="${r.status} — ${new Date(r.finishedAt).toLocaleString()}"></span>`)
    .join('');
  return `<span class="sparkline">${dots}</span>`;
}

// --- Global Process Badge ---
let processCount = 0;

async function updateProcessBadge() {
  try {
    const processes = await API.getProcesses();
    processCount = processes.length;
  } catch {
    processCount = 0;
  }
  renderProcessBadge();
}

function renderProcessBadge() {
  const link = document.querySelector('[data-view="processes"]');
  if (!link) return;
  const badge = link.querySelector('.nav-badge');
  if (processCount > 0) {
    if (badge) {
      badge.textContent = processCount;
    } else {
      link.insertAdjacentHTML('beforeend', `<span class="nav-badge">${processCount}</span>`);
    }
  } else if (badge) {
    badge.remove();
  }
}

// Update badge on WS events
onWS('job:started', () => { processCount++; renderProcessBadge(); });
onWS('job:completed', () => { processCount = Math.max(0, processCount - 1); renderProcessBadge(); });

// --- Cron to Human-Readable ---
function cronToHuman(expr) {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return expr;
  const [min, hour, dom, month, dow] = parts;

  if (min.startsWith('*/') && hour === '*') {
    const n = min.slice(2);
    return n === '1' ? 'Every minute' : `Every ${n} minutes`;
  }

  if (hour === '*' && dom === '*' && dow === '*') {
    return `Hourly at :${String(min).padStart(2, '0')}`;
  }

  const h = parseInt(hour);
  const m = parseInt(min);
  if (isNaN(h) || isNaN(m)) return expr;
  const timeStr = formatTime(h, m);

  if (dom === '*' && dow === '*') return `Daily at ${timeStr}`;

  if (dom === '*' && dow !== '*') {
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const days = parseDow(dow);
    if (!days) return expr;
    const sorted = days.sort((a, b) => a - b);
    if (sorted.length === 5 && sorted.join(',') === '1,2,3,4,5') return `Weekdays at ${timeStr}`;
    if (sorted.length === 2 && sorted.join(',') === '0,6') return `Weekends at ${timeStr}`;
    if (sorted.length === 7) return `Daily at ${timeStr}`;
    return `${sorted.map((d) => dayNames[d]).join(', ')} at ${timeStr}`;
  }

  if (dow === '*' && dom !== '*') {
    return `${dom}${ordinal(parseInt(dom))} of month at ${timeStr}`;
  }

  return expr;
}

// --- Cron Builder ---
const CronBuilder = {
  bound: false,

  init(cronExpr = '') {
    this.populateSelects();
    if (!this.bound) {
      this.bindEvents();
      this.bound = true;
    }

    if (cronExpr) {
      const parsed = this.parseCron(cronExpr);
      if (parsed) {
        this.setSimpleValues(parsed);
        this.setMode('simple');
      } else {
        document.getElementById('cron-raw').value = cronExpr;
        this.setMode('advanced');
      }
    } else {
      this.setSimpleValues({ frequency: 'weekly', hour: '9', minute: '0', days: [1, 2, 3, 4, 5] });
      this.setMode('simple');
    }

    this.generate();
  },

  populateSelects() {
    const hourSel = document.getElementById('cron-hour');
    hourSel.innerHTML = '';
    for (let h = 0; h < 24; h++) {
      const label = h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`;
      hourSel.innerHTML += `<option value="${h}">${label}</option>`;
    }
    hourSel.value = '9';

    const minSel = document.getElementById('cron-minute');
    minSel.innerHTML = '';
    for (let m = 0; m < 60; m += 5) {
      minSel.innerHTML += `<option value="${m}">:${String(m).padStart(2, '0')}</option>`;
    }

    const domSel = document.getElementById('cron-dom');
    domSel.innerHTML = '';
    for (let d = 1; d <= 28; d++) {
      domSel.innerHTML += `<option value="${d}">${d}${ordinal(d)}</option>`;
    }
  },

  bindEvents() {
    document.querySelectorAll('[data-cron-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.setMode(btn.dataset.cronMode));
    });

    document.getElementById('cron-frequency').addEventListener('change', () => {
      this.updateVisibleFields();
      this.generate();
    });

    ['cron-interval', 'cron-hour', 'cron-minute', 'cron-dom'].forEach((id) => {
      document.getElementById(id).addEventListener('change', () => this.generate());
    });

    document.querySelectorAll('.cron-day').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.classList.toggle('active');
        this.generate();
      });
    });

    document.getElementById('cron-raw').addEventListener('input', () => {
      const val = document.getElementById('cron-raw').value.trim();
      document.getElementById('job-cron').value = val;
      this.updatePreview(val);
    });
  },

  setMode(mode) {
    document.querySelectorAll('[data-cron-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cronMode === mode);
    });
    document.getElementById('cron-simple').hidden = mode !== 'simple';
    document.getElementById('cron-advanced').hidden = mode !== 'advanced';

    if (mode === 'advanced') {
      document.getElementById('cron-raw').value = document.getElementById('job-cron').value;
    } else {
      this.generate();
    }
  },

  updateVisibleFields() {
    const freq = document.getElementById('cron-frequency').value;
    document.getElementById('cron-interval-wrap').hidden = freq !== 'minutes';
    document.getElementById('cron-time-row').hidden = freq === 'minutes';
    document.getElementById('cron-hour-wrap').hidden = freq === 'hourly';
    document.getElementById('cron-dow-wrap').hidden = freq !== 'weekly';
    document.getElementById('cron-dom-wrap').hidden = freq !== 'monthly';
  },

  generate() {
    const freq = document.getElementById('cron-frequency').value;
    let cron;

    switch (freq) {
      case 'minutes': {
        const interval = document.getElementById('cron-interval').value;
        cron = `*/${interval} * * * *`;
        break;
      }
      case 'hourly': {
        const minute = document.getElementById('cron-minute').value;
        cron = `${minute} * * * *`;
        break;
      }
      case 'daily': {
        const minute = document.getElementById('cron-minute').value;
        const hour = document.getElementById('cron-hour').value;
        cron = `${minute} ${hour} * * *`;
        break;
      }
      case 'weekly': {
        const minute = document.getElementById('cron-minute').value;
        const hour = document.getElementById('cron-hour').value;
        const days = [...document.querySelectorAll('.cron-day.active')]
          .map((b) => b.dataset.day)
          .sort()
          .join(',');
        cron = `${minute} ${hour} * * ${days || '*'}`;
        break;
      }
      case 'monthly': {
        const minute = document.getElementById('cron-minute').value;
        const hour = document.getElementById('cron-hour').value;
        const dom = document.getElementById('cron-dom').value;
        cron = `${minute} ${hour} ${dom} * *`;
        break;
      }
    }

    document.getElementById('job-cron').value = cron;
    this.updatePreview(cron);
  },

  parseCron(expr) {
    const parts = expr.trim().split(/\s+/);
    if (parts.length !== 5) return null;
    const [min, hour, dom, month, dow] = parts;

    if (month !== '*') return null;

    if (min.startsWith('*/') && hour === '*' && dom === '*' && dow === '*') {
      return { frequency: 'minutes', interval: min.slice(2) };
    }

    if (/^\d+$/.test(min) && hour === '*' && dom === '*' && dow === '*') {
      return { frequency: 'hourly', minute: min };
    }

    if (!/^\d+$/.test(min) || !/^\d+$/.test(hour)) return null;

    if (dom === '*' && dow === '*') {
      return { frequency: 'daily', hour, minute: min };
    }

    if (dom === '*' && dow !== '*') {
      const days = parseDow(dow);
      if (!days) return null;
      return { frequency: 'weekly', hour, minute: min, days };
    }

    if (/^\d+$/.test(dom) && dow === '*') {
      return { frequency: 'monthly', hour, minute: min, dom };
    }

    return null;
  },

  setSimpleValues({ frequency, interval, hour, minute, days, dom }) {
    document.getElementById('cron-frequency').value = frequency;
    this.updateVisibleFields();

    if (interval) document.getElementById('cron-interval').value = interval;
    if (hour) document.getElementById('cron-hour').value = hour;
    if (minute) document.getElementById('cron-minute').value = minute;
    if (dom) document.getElementById('cron-dom').value = dom;

    document.querySelectorAll('.cron-day').forEach((btn) => btn.classList.remove('active'));
    if (days) {
      days.forEach((d) => {
        const btn = document.querySelector(`.cron-day[data-day="${d}"]`);
        if (btn) btn.classList.add('active');
      });
    }
  },

  updatePreview(cron) {
    document.getElementById('cron-human').textContent = cronToHuman(cron);
    document.getElementById('cron-expr').textContent = cron;
  },
};

// --- Router ---
const app = document.getElementById('app');

function navigate(hash) {
  location.hash = hash;
}

async function route() {
  const hash = location.hash || '#/';
  const parts = hash.replace('#/', '').split('/');

  // Update nav active state
  document.querySelectorAll('.nav-link').forEach((link) => {
    const view = link.dataset.view;
    link.classList.toggle('active', view === (parts[0] || 'jobs'));
  });

  // Clean up processes view if navigating away
  if (parts[0] !== 'processes' && processesCleanup) {
    processesCleanup();
    processesCleanup = null;
  }

  if (parts[0] === '' || parts[0] === 'jobs') {
    await renderJobsList();
  } else if (parts[0] === 'processes') {
    await renderProcesses();
  } else if (parts[0] === 'job' && parts[1] && parts[2] === 'results') {
    await renderJobResults(parts[1]);
  } else {
    await renderJobsList();
  }
}

window.addEventListener('hashchange', route);

// --- Jobs List View ---
async function renderJobsList() {
  const [jobs, statusData] = await Promise.all([API.getJobs(), API.getStatus()]);
  const statusMap = {};
  const historyMap = {};
  const nextRunMap = {};

  // Build next-run map from status API
  for (const js of statusData.jobs) {
    nextRunMap[js.id] = js.nextRun;
  }

  // Fetch last result + history for each job
  await Promise.all(
    jobs.map(async (job) => {
      const results = await API.getResults(job.id, 10);
      statusMap[job.id] = results[0] ?? null;
      historyMap[job.id] = results;
    })
  );

  if (jobs.length === 0) {
    app.innerHTML = `
      <div class="jobs-header">
        <h2>Jobs</h2>
      </div>
      <div class="empty-state">
        <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="2" y="3" width="20" height="18" rx="2"/>
          <path d="M6 15l3-3-3-3"/>
          <path d="M12 15h5"/>
        </svg>
        <h3>No jobs configured</h3>
        <p>Create your first automated job to get started</p>
        <button class="btn" id="new-job-btn">+ New Job</button>
      </div>
    `;
    document.getElementById('new-job-btn').addEventListener('click', () => openJobDialog());
    return;
  }

  app.innerHTML = `
    <div class="jobs-header">
      <h2>Jobs</h2>
      <button class="btn" id="new-job-btn">+ New Job</button>
    </div>
    <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Status</th>
          <th>Name</th>
          <th>Schedule</th>
          <th>Next Run</th>
          <th>History</th>
          <th>Last Result</th>
          <th>Cost</th>
          <th>Enabled</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${jobs.map((job) => {
          const last = statusMap[job.id];
          const statusClass = last?.status ?? 'none';
          const nextRun = nextRunMap[job.id];
          return `
            <tr data-job-row="${job.id}" style="cursor:pointer">
              <td><span class="status-badge ${statusClass}">${statusLabel(statusClass)}</span></td>
              <td class="name-cell">${escapeHtml(job.name)}</td>
              <td>${escapeHtml(cronToHuman(job.cron))}</td>
              <td><span class="next-run ${job.enabled ? '' : 'disabled'}">${job.enabled ? formatRelativeTime(nextRun) : 'disabled'}</span></td>
              <td>${renderSparkline(historyMap[job.id])}</td>
              <td class="excerpt">${last ? escapeHtml(last.excerpt) : '—'}</td>
              <td class="cost-cell">${last?.costUsd != null ? `$${last.costUsd.toFixed(4)}` : '—'}</td>
              <td>
                <input type="checkbox" class="toggle" data-job-id="${job.id}"
                  aria-label="Toggle ${escapeAttr(job.name)}" ${job.enabled ? 'checked' : ''}>
              </td>
              <td>
                <button class="btn btn-sm" data-run="${job.id}">Run</button>
                <button class="btn btn-sm btn-muted" data-edit="${job.id}">Edit</button>
                <button class="btn btn-sm btn-muted" data-results="${job.id}">Results</button>
                <button class="btn btn-sm btn-danger" data-delete="${job.id}">Del</button>
              </td>
            </tr>`;
        }).join('')}
      </tbody>
    </table>
    </div>
  `;

  // Live-update job status via WebSocket
  const unsubs = [];

  unsubs.push(onWS('job:started', (data) => {
    const row = app.querySelector(`[data-run="${data.jobId}"]`)?.closest('tr');
    if (!row) return;
    const badge = row.querySelector('.status-badge');
    if (badge) {
      badge.className = 'status-badge running';
      badge.textContent = 'Running';
    }
    const excerpt = row.querySelector('.excerpt');
    if (excerpt) excerpt.textContent = '...';
  }));

  unsubs.push(onWS('job:completed', (data) => {
    const row = app.querySelector(`[data-run="${data.jobId}"]`)?.closest('tr');
    if (!row) return;
    const badge = row.querySelector('.status-badge');
    if (badge) {
      badge.className = `status-badge ${data.status}`;
      badge.textContent = statusLabel(data.status);
    }
    const excerpt = row.querySelector('.excerpt');
    if (excerpt) excerpt.textContent = data.excerpt ?? '';
  }));

  // Clean up listeners when view changes
  const observer = new MutationObserver(() => {
    if (!app.querySelector('[data-run]')) {
      unsubs.forEach((fn) => fn());
      observer.disconnect();
    }
  });
  observer.observe(app, { childList: true });

  // Event listeners
  document.getElementById('new-job-btn').addEventListener('click', () => openJobDialog());

  app.querySelectorAll('[data-job-row]').forEach((el) => {
    el.addEventListener('click', (e) => {
      // Don't navigate if clicking interactive elements
      if (e.target.closest('button, input, .toggle, a')) return;
      navigate(`#/job/${el.dataset.jobRow}/results`);
    });
  });

  app.querySelectorAll('.toggle').forEach((el) => {
    el.addEventListener('change', async (e) => {
      await API.updateJob(e.target.dataset.jobId, { enabled: e.target.checked });
    });
  });

  app.querySelectorAll('[data-run]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const jobId = e.target.dataset.run;
      await API.runJob(jobId);
      openLiveDialog(jobId);
    });
  });

  app.querySelectorAll('[data-edit]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const job = jobs.find((j) => j.id === e.target.dataset.edit);
      openJobDialog(job);
    });
  });

  app.querySelectorAll('[data-results]').forEach((el) => {
    el.addEventListener('click', (e) => {
      navigate(`#/job/${e.target.dataset.results}/results`);
    });
  });

  app.querySelectorAll('[data-delete]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      if (confirm('Delete this job?')) {
        await API.deleteJob(e.target.dataset.delete);
        await renderJobsList();
      }
    });
  });
}

// --- Processes View ---
let processesCleanup = null;

async function renderProcesses() {
  // Clean up previous timers/listeners
  if (processesCleanup) { processesCleanup(); processesCleanup = null; }

  const processes = await API.getProcesses();

  if (processes.length === 0) {
    app.innerHTML = `
      <div class="jobs-header">
        <h2>Processes</h2>
      </div>
      <div class="empty-state">
        <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"/>
          <path d="M8 12h8"/>
        </svg>
        <h3>No running processes</h3>
        <p>Processes will appear here when jobs are executing</p>
      </div>
    `;

    // Still listen for new jobs starting
    const unsub = onWS('job:started', () => renderProcesses());
    processesCleanup = () => unsub();
    return;
  }

  // Track output buffers for expandable output
  const outputBuffers = {};
  processes.forEach((p) => { outputBuffers[p.jobId] = ''; });

  app.innerHTML = `
    <div class="jobs-header">
      <h2>Processes</h2>
    </div>
    <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Status</th>
          <th>Job</th>
          <th>PID</th>
          <th>Started</th>
          <th>Duration</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${processes.map((p) => `
            <tr data-process-job="${p.jobId}">
              <td><span class="status-badge running">${statusLabel('running')}</span></td>
              <td class="name-cell">${escapeHtml(p.jobName)}</td>
              <td><code>${p.pid}</code></td>
              <td>${new Date(p.startedAt).toLocaleTimeString()}</td>
              <td class="duration-cell" data-started="${p.startedAt}">${formatDuration(p.startedAt)}</td>
              <td>
                <button class="process-expand" data-expand="${p.jobId}">Output</button>
                <button class="btn btn-sm btn-danger" data-kill="${p.jobId}">Kill</button>
              </td>
            </tr>
            <tr data-output-row="${p.jobId}" hidden>
              <td colspan="6" style="padding:0.5rem 1rem">
                <div class="process-output" data-output="${p.jobId}"></div>
              </td>
            </tr>`).join('')}
      </tbody>
    </table>
    </div>
  `;

  // Duration ticker — update every second
  const ticker = setInterval(() => {
    app.querySelectorAll('.duration-cell').forEach((el) => {
      el.textContent = formatDuration(el.dataset.started);
    });
  }, 1000);

  // Kill buttons
  app.querySelectorAll('[data-kill]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      if (confirm('Kill this process?')) {
        await API.killProcess(e.target.dataset.kill);
        await renderProcesses();
      }
    });
  });

  // Expand/collapse output
  app.querySelectorAll('[data-expand]').forEach((el) => {
    el.addEventListener('click', () => {
      const jobId = el.dataset.expand;
      const row = app.querySelector(`[data-output-row="${jobId}"]`);
      const isHidden = row.hidden;
      row.hidden = !isHidden;
      el.textContent = isHidden ? 'Hide' : 'Output';
    });
  });

  // Stream output via WS
  const unsubs = [];
  unsubs.push(onWS('job:output', (data) => {
    if (outputBuffers[data.jobId] !== undefined) {
      outputBuffers[data.jobId] += data.chunk;
      const el = app.querySelector(`[data-output="${data.jobId}"]`);
      if (el) {
        el.textContent = outputBuffers[data.jobId];
        el.scrollTop = el.scrollHeight;
      }
    }
  }));

  // Auto-refresh on start/complete
  unsubs.push(onWS('job:completed', () => renderProcesses()));
  unsubs.push(onWS('job:started', () => renderProcesses()));

  processesCleanup = () => {
    clearInterval(ticker);
    unsubs.forEach((fn) => fn());
  };
}

// --- Job Results View ---
async function renderJobResults(jobId) {
  const results = await API.getResults(jobId);
  let job;
  try {
    const jobs = await API.getJobs();
    job = jobs.find((j) => j.id === jobId);
  } catch {}

  app.innerHTML = `
    <a href="#/" class="back-link">&larr; Back to Jobs</a>
    <h2>Results: ${job ? escapeHtml(job.name) : jobId}</h2>
    ${renderDurationChart(results)}
    <div id="results-list">
      ${results.length === 0 ? '<p style="color:var(--text-muted)">No results yet.</p>' : ''}
      ${results.map((r) => renderResultCard(jobId, r, job)).join('')}
    </div>
  `;

  bindResultActions(jobId, job);
}

function renderResultCard(jobId, result, job, nested = false) {
  const allActions = [
    ...(job?.suggestedActions ?? []),
    ...(result.suggestedActions ?? []),
  ];
  const uniqueActions = [...new Set(allActions)];

  return `
    <div class="result-card ${nested ? 'followup-nested' : ''}" data-result-id="${result.id}">
      <div class="meta">
        <span class="status-dot ${result.status}"></span>
        <span>${result.status}</span>
        <span>${new Date(result.finishedAt).toLocaleString()}</span>
        ${result.costUsd != null ? `<span class="cost-info">${formatCost(result)}</span>` : ''}
        ${!nested ? `<button class="btn btn-sm btn-muted" data-export-result="${result.id}">Export</button>` : ''}
        ${!nested ? `<button class="btn btn-sm btn-danger result-delete" data-delete-result="${result.id}">Del</button>` : ''}
      </div>
      <div class="output">${renderMarkdown(result.fullOutput)}</div>
      <div class="actions-bar">
        ${uniqueActions.map((a) =>
          `<button class="btn btn-sm" data-action="${escapeAttr(a)}" data-result="${result.id}">${escapeHtml(a)}</button>`
        ).join('')}
      </div>
      <div class="followup-bar">
        <input type="text" placeholder="Ask a follow-up..." data-followup-input="${result.id}">
        <button class="btn btn-sm" data-followup-send="${result.id}">Send</button>
      </div>
      ${(result.followUps ?? []).map((fu) => renderResultCard(jobId, fu, job, true)).join('')}
    </div>
  `;
}

function bindResultActions(jobId, job) {
  // We need access to results for export — store them on the result cards
  const resultCards = app.querySelectorAll('.result-card[data-result-id]');

  app.querySelectorAll('[data-delete-result]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      if (confirm('Delete this result?')) {
        await API.deleteResult(jobId, e.target.dataset.deleteResult);
        await renderJobResults(jobId);
      }
    });
  });

  app.querySelectorAll('[data-export-result]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const resultId = e.target.dataset.exportResult;
      try {
        const result = await API.getResult(jobId, resultId);
        exportResult(job?.name ?? jobId, result);
      } catch (err) {
        console.error('Export failed:', err);
      }
    });
  });

  app.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const action = e.target.dataset.action;
      const resultId = e.target.dataset.result;
      // Open dialog BEFORE calling API to avoid missing WS events
      openLiveDialog(jobId, resultId, 'followup');
      await API.runFollowUp(jobId, resultId, action);
    });
  });

  app.querySelectorAll('[data-followup-send]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const resultId = e.target.dataset.followupSend;
      const input = app.querySelector(`[data-followup-input="${resultId}"]`);
      const prompt = input.value.trim();
      if (!prompt) return;
      input.value = '';
      // Open dialog BEFORE calling API to avoid missing WS events
      openLiveDialog(jobId, resultId, 'followup');
      await API.runFollowUp(jobId, resultId, prompt);
    });
  });
}

// --- Job Dialog ---
function openJobDialog(existing = null) {
  const dialog = document.getElementById('job-dialog');
  const title = document.getElementById('job-dialog-title');
  const submit = document.getElementById('job-submit');
  const form = document.getElementById('job-form');

  title.textContent = existing ? 'Edit Job' : 'New Job';
  submit.textContent = existing ? 'Save' : 'Create';

  document.getElementById('job-name').value = existing?.name ?? '';
  document.getElementById('job-prompt').value = existing?.prompt ?? '';
  document.getElementById('job-cwd').value = existing?.workingDirectory ?? '';
  document.getElementById('job-actions').value = (existing?.suggestedActions ?? []).join(', ');
  document.getElementById('job-enabled').checked = existing?.enabled ?? true;

  CronBuilder.init(existing?.cron ?? '');

  document.getElementById('job-cancel').onclick = () => dialog.close();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = {
      name: document.getElementById('job-name').value,
      prompt: document.getElementById('job-prompt').value,
      workingDirectory: document.getElementById('job-cwd').value,
      cron: document.getElementById('job-cron').value,
      suggestedActions: document.getElementById('job-actions').value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      enabled: document.getElementById('job-enabled').checked,
    };

    if (existing) {
      await API.updateJob(existing.id, data);
    } else {
      await API.createJob(data);
    }
    dialog.close();
    await renderJobsList();
  };

  dialog.showModal();
}

// --- Live Execution Dialog ---
function openLiveDialog(jobId, resultId = null, type = 'job') {
  const dialog = document.getElementById('live-dialog');
  const title = document.getElementById('live-title');
  const output = document.getElementById('live-output');
  const actions = document.getElementById('live-actions');
  const followup = document.getElementById('live-followup');
  const closeBtn = document.getElementById('live-close');

  title.textContent = 'Running...';
  output.textContent = '';
  actions.hidden = true;
  actions.innerHTML = '';
  followup.hidden = true;
  closeBtn.hidden = true;

  const eventPrefix = type === 'followup' ? 'followup' : 'job';

  const unsubs = [];

  unsubs.push(onWS(`${eventPrefix}:output`, (data) => {
    if (type === 'followup' ? data.resultId === resultId : data.jobId === jobId) {
      output.textContent += data.chunk;
      output.scrollTop = output.scrollHeight;
    }
  }));

  const completeEvent = type === 'followup' ? 'followup:completed' : 'job:completed';
  unsubs.push(onWS(completeEvent, (data) => {
    const match = type === 'followup' ? data.resultId === resultId : data.jobId === jobId;
    if (match) {
      const completedResultId = data.followUp?.id ?? resultId;
      title.textContent = `Complete — ${data.status ?? data.followUp?.status ?? 'done'}`;
      closeBtn.hidden = false;
      followup.hidden = false;

      // Show cost info if available
      if (data.followUp?.costUsd != null || data.costUsd != null) {
        const costResult = data.followUp ?? data;
        const costText = formatCost(costResult);
        if (costText) {
          const costEl = document.createElement('div');
          costEl.className = 'cost-info';
          costEl.style.marginTop = '0.5rem';
          costEl.textContent = costText;
          output.parentNode.insertBefore(costEl, output.nextSibling);
        }
      }

      const sendBtn = document.getElementById('live-followup-send');
      const input = document.getElementById('live-followup-input');
      sendBtn.onclick = async () => {
        const prompt = input.value.trim();
        if (!prompt) return;
        input.value = '';
        unsubs.forEach((fn) => fn());
        dialog.close();
        // Open dialog BEFORE calling API to avoid missing WS events
        openLiveDialog(jobId, completedResultId, 'followup');
        await API.runFollowUp(jobId, completedResultId, prompt);
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') sendBtn.onclick();
      };
    }
  }));

  const cleanup = () => {
    unsubs.forEach((fn) => fn());
    dialog.removeEventListener('close', onDialogClose);
  };

  const onDialogClose = () => {
    cleanup();
    route();
  };

  dialog.addEventListener('close', onDialogClose);

  closeBtn.onclick = () => {
    cleanup();
    dialog.close();
    route();
  };

  dialog.showModal();
}

// --- Helpers ---
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str ?? '';
  return div.innerHTML;
}

function escapeAttr(str) {
  return (str ?? '').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// --- Initial Route ---
initTheme();
initSearch();
route();
updateProcessBadge();
