import type { IdeExtension, SlideItem } from '../types/workspace';

export const IDE_EXTENSIONS: IdeExtension[] = [
  {
    id: 'huglies.copilot',
    name: 'Huglies AI Copilot',
    publisher: 'Huglies',
    description: 'Context-aware inline refactoring, multi-file generation, and terminal command suggestions.',
    category: 'AI',
  },
  {
    id: 'huglies.ts-strict',
    name: 'TypeScript & JS Inspector',
    publisher: 'Huglies',
    description: 'Live syntax diagnostics, bracket checking, and unused variable hints in the editor.',
    category: 'Language',
  },
  {
    id: 'huglies.prettier',
    name: 'Code Formatter Pro',
    publisher: 'Huglies',
    description: 'One-click code indentation and consistent formatting for JS, TS, JSON, HTML, and CSS.',
    category: 'Formatting',
  },
  {
    id: 'huglies.rest-client',
    name: 'REST Endpoint Runner',
    publisher: 'Huglies',
    description: 'Run curl-style requests directly from the IDE terminal against your project API routes.',
    category: 'API',
  },
];

export const DEFAULT_DOC_TEXT = `# Q1 Product Launch Brief

## Executive Summary
Huglies AI Workspace brings together document authoring, financial modeling, executive presentations, and developer tooling in a single unified environment.

## Key Milestones
- Finalize collaborative review workflows across Docs, Sheets, and Slides
- Ship Developer Workspace with Code IDE & Backend and Prompt Builder
- Enable real Firestore persistence and custom API endpoints for built applications

## Next Steps
Use the Huglies AI assistant panel on the right to expand sections, rewrite tone, or convert this brief into a presentation deck.`;

export const DEFAULT_SHEET_CELLS: Record<string, string> = {
  A1: 'Category',
  B1: 'Q1 Budget',
  C1: 'Q1 Actual',
  D1: 'Variance',
  A2: 'Cloud Infrastructure',
  B2: '4200',
  C2: '3890',
  D2: '=B2-C2',
  A3: 'AI Compute',
  B3: '6500',
  C3: '6120',
  D3: '=B3-C3',
  A4: 'Design & Research',
  B4: '3200',
  C4: '3100',
  D4: '=B4-C4',
  A5: 'Developer Tooling',
  B5: '2800',
  C5: '2450',
  D5: '=B5-C5',
  A6: 'Total',
  B6: '=SUM(B2:B5)',
  C6: '=SUM(C2:C5)',
  D6: '=SUM(D2:D5)',
};

export const DEFAULT_SLIDES: SlideItem[] = [
  {
    id: 'slide-1',
    title: 'Huglies AI Workspace',
    subtitle: 'Unified productivity and full-stack software creation',
    body: 'Docs, Sheets, Slides, Files, and an integrated Developer Workspace built for modern teams.',
    layout: 'cover',
    notes: 'Introduce the core vision: seamless transition between business documents and shipped software.',
    accentColor: '#111111',
  },
  {
    id: 'slide-2',
    title: 'Core Workspace Suite',
    subtitle: 'Every day-to-day tool enhanced by Huglies AI',
    body: 'Draft strategy memos in Docs\nModel forecasts with live formulas in Sheets\nCraft executive decks in Slides\nOrganize assets in Files',
    layout: 'bullets',
    notes: 'Highlight that Huglies AI can read and directly edit any open workspace document.',
    accentColor: '#000000',
  },
  {
    id: 'slide-3',
    title: 'Developer Workspace Modes',
    subtitle: 'Two integrated environments under one roof',
    body: '1. Code IDE & Backend with extensions, terminal, AI Agent, Data, APIs & Secrets\n2. Prompt Builder with live Preview, Code toggle, ZIP export, and one-click publishing',
    layout: 'split',
    notes: 'Show how projects built in Prompt Builder stay synced with Code IDE & Backend.',
    accentColor: '#111111',
  },
];

export const STARTER_PROJECT_FILES = [
  {
    path: 'index.html',
    language: 'html',
    content: `<main class="shell">
  <header class="topbar">
    <div>
      <h1>TaskPulse Tracker</h1>
      <p>Backed by real Firestore data & custom Backend API routes</p>
    </div>
    <button id="refreshBtn" class="btn-secondary">Refresh</button>
  </header>

  <form id="taskForm" class="card form-row">
    <input id="titleInput" type="text" placeholder="Add a team deliverable..." required />
    <select id="priorityInput">
      <option value="High">High</option>
      <option value="Medium" selected>Medium</option>
      <option value="Low">Low</option>
    </select>
    <button type="submit" class="btn-primary">Add Task</button>
  </form>

  <section class="card">
    <div class="section-head">
      <h2>Active Deliverables</h2>
      <span id="summaryLabel" class="muted">Loading...</span>
    </div>
    <ul id="taskList" class="task-list"></ul>
  </section>
</main>`,
  },
  {
    path: 'styles.css',
    language: 'css',
    content: `body {
  background: #ffffff;
  color: #111111;
  font-family: system-ui, -apple-system, sans-serif;
  margin: 0;
  padding: 24px;
}
.shell { max-width: 760px; margin: 0 auto; display: grid; gap: 16px; }
.topbar { display: flex; justify-content: space-between; align-items: center; }
.topbar h1 { margin: 0; font-size: 22px; }
.topbar p { margin: 4px 0 0; color: #525252; font-size: 13px; }
.card { background: #fff; border: 1px solid #e5e5e5; border-radius: 12px; padding: 16px; }
.form-row { display: flex; gap: 10px; }
.form-row input { flex: 1; padding: 10px 12px; border: 1px solid #d4d4d4; border-radius: 8px; }
.form-row select { padding: 10px 12px; border: 1px solid #d4d4d4; border-radius: 8px; background: #fff; }
.btn-primary { background: #000000; color: #ffffff; border: 0; padding: 10px 16px; border-radius: 8px; cursor: pointer; font-weight: 600; }
.btn-secondary { background: #ffffff; color: #111111; border: 1px solid #d4d4d4; padding: 8px 14px; border-radius: 8px; cursor: pointer; }
.section-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
.section-head h2 { margin: 0; font-size: 15px; }
.muted { font-size: 12px; color: #737373; }
.task-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
.task-row { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border: 1px solid #e5e5e5; border-radius: 8px; }
.delete-btn { background: transparent; border: 1px solid #d4d4d4; border-radius: 6px; padding: 4px 8px; color: #111111; cursor: pointer; font-size: 12px; font-weight: 600; }`,
  },
  {
    path: 'app.js',
    language: 'javascript',
    content: `const listEl = document.getElementById('taskList');
const summaryEl = document.getElementById('summaryLabel');
const formEl = document.getElementById('taskForm');
const titleEl = document.getElementById('titleInput');
const priorityEl = document.getElementById('priorityInput');
const refreshBtn = document.getElementById('refreshBtn');

async function loadTasks() {
  const res = await HugliesRuntime.api.call('GET', '/tasks/summary');
  const items = res.items || [];
  summaryEl.textContent = items.length + ' items (' + (res.highPriorityCount || 0) + ' high priority)';
  listEl.innerHTML = '';
  if (items.length === 0) {
    listEl.innerHTML = '<li class="muted">No tasks yet. Add one above!</li>';
    return;
  }
  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'task-row';
    const left = document.createElement('span');
    left.textContent = item.title + ' · ' + (item.priority || 'Medium');
    const del = document.createElement('button');
    del.className = 'delete-btn';
    del.textContent = 'Remove';
    del.onclick = async () => {
      await HugliesRuntime.data.remove('tasks', item.id);
      await loadTasks();
    };
    li.append(left, del);
    listEl.appendChild(li);
  }
}

formEl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = titleEl.value.trim();
  if (!title) return;
  await HugliesRuntime.data.create('tasks', {
    title,
    priority: priorityEl.value,
    status: 'Open',
  });
  titleEl.value = '';
  await loadTasks();
});

refreshBtn.addEventListener('click', loadTasks);
loadTasks();`,
  },
];

export const STARTER_API_ROUTES = [
  {
    method: 'GET' as const,
    routePath: '/tasks/summary',
    description: 'Lists tasks and computes high-priority metrics on the server.',
    usesSecrets: false,
    handlerCode: `const items = db.list('tasks');
const highPriorityCount = items.filter((t) => t.priority === 'High').length;
return res.status(200).json({
  items,
  total: items.length,
  highPriorityCount,
  hasWebhookSecret: Boolean(secrets.WEBHOOK_SECRET),
});`,
  },
  {
    method: 'POST' as const,
    routePath: '/tasks',
    description: 'Creates a new task record via backend validation.',
    usesSecrets: false,
    handlerCode: `if (!req.body || !req.body.title) {
  return res.status(400).json({ error: 'Task title is required.' });
}
const created = db.create('tasks', {
  title: String(req.body.title).slice(0, 120),
  priority: req.body.priority || 'Medium',
  status: 'Open',
});
return res.status(201).json(created);`,
  },
];

export const STARTER_RECORDS = [
  { collectionName: 'tasks', data: { title: 'Finalize Q1 API schema', priority: 'High', status: 'Open' } },
  { collectionName: 'tasks', data: { title: 'Configure production secrets', priority: 'Medium', status: 'Open' } },
  { collectionName: 'tasks', data: { title: 'Publish customer portal', priority: 'High', status: 'Open' } },
];
