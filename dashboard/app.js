// --- API Client ---
const API = {
  async getJobs() {
    const res = await fetch('/api/jobs');
    return res.json();
  },
  async createJob(data) {
    const res = await fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return res.json();
  },
  async updateJob(id, data) {
    const res = await fetch(`/api/jobs/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return res.json();
  },
  async deleteJob(id) {
    await fetch(`/api/jobs/${id}`, { method: 'DELETE' });
  },
  async runJob(id) {
    const res = await fetch(`/api/jobs/${id}/run`, { method: 'POST' });
    return res.json();
  },
  async getResults(jobId, limit = 50) {
    const res = await fetch(`/api/jobs/${jobId}/results?limit=${limit}`);
    return res.json();
  },
  async getResult(jobId, resultId) {
    const res = await fetch(`/api/jobs/${jobId}/results/${resultId}`);
    return res.json();
  },
  async runFollowUp(jobId, resultId, prompt) {
    const res = await fetch(`/api/jobs/${jobId}/results/${resultId}/followup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    return res.json();
  },
};

// --- WebSocket ---
let ws;
const wsListeners = new Map();

function connectWS() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}/ws`);
  ws.onmessage = (evt) => {
    const { event, data } = JSON.parse(evt.data);
    const listeners = wsListeners.get(event) ?? [];
    listeners.forEach((fn) => fn(data));
  };
  ws.onclose = () => setTimeout(connectWS, 3000);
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

// --- Cron to Human-Readable ---
function cronToHuman(expr) {
  const presets = {
    '0 * * * *': 'Every hour',
    '0 9 * * *': 'Daily at 9am',
    '0 9 * * 1-5': 'Weekdays at 9am',
    '0 9 * * 1': 'Monday at 9am',
    '0 9 1 * *': 'First of month at 9am',
  };
  return presets[expr] ?? expr;
}

// --- Router ---
const app = document.getElementById('app');

function navigate(hash) {
  location.hash = hash;
}

async function route() {
  const hash = location.hash || '#/';
  const parts = hash.replace('#/', '').split('/');

  if (parts[0] === '' || parts[0] === 'jobs') {
    await renderJobsList();
  } else if (parts[0] === 'job' && parts[1] && parts[2] === 'results') {
    await renderJobResults(parts[1]);
  } else {
    await renderJobsList();
  }
}

window.addEventListener('hashchange', route);

// --- Jobs List View ---
async function renderJobsList() {
  const jobs = await API.getJobs();
  const statusMap = {};

  // Fetch last result for each job
  await Promise.all(
    jobs.map(async (job) => {
      const results = await API.getResults(job.id, 1);
      statusMap[job.id] = results[0] ?? null;
    })
  );

  app.innerHTML = `
    <div class="jobs-header">
      <h2>Jobs</h2>
      <button class="btn" id="new-job-btn">+ New Job</button>
    </div>
    <table>
      <thead>
        <tr>
          <th>Status</th>
          <th>Name</th>
          <th>Schedule</th>
          <th>Directory</th>
          <th>Last Result</th>
          <th>Enabled</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${jobs.map((job) => {
          const last = statusMap[job.id];
          const statusClass = last?.status ?? 'none';
          return `
            <tr>
              <td><span class="status-dot ${statusClass}"></span></td>
              <td>${escapeHtml(job.name)}</td>
              <td>${escapeHtml(cronToHuman(job.cron))}</td>
              <td class="excerpt">${escapeHtml(job.workingDirectory)}</td>
              <td class="excerpt">${last ? escapeHtml(last.excerpt) : '—'}</td>
              <td>
                <input type="checkbox" class="toggle" data-job-id="${job.id}"
                  ${job.enabled ? 'checked' : ''}>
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
  `;

  // Event listeners
  document.getElementById('new-job-btn').addEventListener('click', () => openJobDialog());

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
  app.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const action = e.target.dataset.action;
      const resultId = e.target.dataset.result;
      await API.runFollowUp(jobId, resultId, action);
      openLiveDialog(jobId, resultId, 'followup');
    });
  });

  app.querySelectorAll('[data-followup-send]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const resultId = e.target.dataset.followupSend;
      const input = app.querySelector(`[data-followup-input="${resultId}"]`);
      const prompt = input.value.trim();
      if (!prompt) return;
      input.value = '';
      await API.runFollowUp(jobId, resultId, prompt);
      openLiveDialog(jobId, resultId, 'followup');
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
  document.getElementById('job-cron').value = existing?.cron ?? '';
  document.getElementById('job-actions').value = (existing?.suggestedActions ?? []).join(', ');
  document.getElementById('job-enabled').checked = existing?.enabled ?? true;

  // Cron presets
  document.getElementById('cron-presets').onchange = (e) => {
    if (e.target.value) document.getElementById('job-cron').value = e.target.value;
  };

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

      const sendBtn = document.getElementById('live-followup-send');
      const input = document.getElementById('live-followup-input');
      sendBtn.onclick = async () => {
        const prompt = input.value.trim();
        if (!prompt) return;
        input.value = '';
        unsubs.forEach((fn) => fn());
        dialog.close();
        await API.runFollowUp(jobId, completedResultId, prompt);
        openLiveDialog(jobId, completedResultId, 'followup');
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') sendBtn.onclick();
      };
    }
  }));

  closeBtn.onclick = () => {
    unsubs.forEach((fn) => fn());
    dialog.close();
    route(); // refresh current view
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
route();
