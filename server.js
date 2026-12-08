// Aria — a personal AI agent (Muse-style). No dependencies: node server.js
// AI: MiniMax OpenAI-compatible API. Set MINIMAX_API_KEY (and optionally MINIMAX_MODEL, MINIMAX_BASE_URL).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = +process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const MM_KEY = process.env.MINIMAX_API_KEY || '';
const MM_BASE = (process.env.MINIMAX_BASE_URL || 'https://api.minimax.io/v1').replace(/\/$/, '');
const MM_MODEL = process.env.MINIMAX_MODEL || 'MiniMax-M3';
const MAX_STEPS = 6;

fs.mkdirSync(DATA_DIR, { recursive: true });
let db = { users: {} };
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  }, 200);
}

const id = () => crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');

function newUser(name, pw) {
  const salt = id();
  return {
    name, salt, pass: hash(pw, salt), token: crypto.randomBytes(24).toString('hex'),
    created: now(), memory: [], tasks: [], expenses: [], approvals: [], notifications: [],
    chats: {}, settings: { currency: 'GBP', timezone: 'Europe/London' },
  };
}

function userByToken(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer\s+/, '');
  if (!t) return null;
  return Object.values(db.users).find(u => u.token === t) || null;
}

// ---------- tools the agent can use ----------
const TOOLS = [
  { name: 'remember', description: 'Save a durable fact about the user (preferences, people, goals, routines) to long-term memory. Use whenever the user tells you something worth remembering.',
    parameters: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] } },
  { name: 'forget', description: 'Delete a memory by id when the user asks you to forget something or it is outdated.',
    parameters: { type: 'object', properties: { memory_id: { type: 'string' } }, required: ['memory_id'] } },
  { name: 'create_task', description: 'Create a to-do or reminder. If the user gives a time, set due as ISO 8601 with timezone offset. The user is reminded when it is due.',
    parameters: { type: 'object', properties: { title: { type: 'string' }, due: { type: 'string', description: 'ISO 8601 date-time, optional' }, notes: { type: 'string' } }, required: ['title'] } },
  { name: 'list_tasks', description: 'List the user\'s tasks and reminders.',
    parameters: { type: 'object', properties: { include_done: { type: 'boolean' } } } },
  { name: 'complete_task', description: 'Mark a task done.',
    parameters: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
  { name: 'log_expense', description: 'Record money the user spent.',
    parameters: { type: 'object', properties: { amount: { type: 'number' }, category: { type: 'string', description: 'e.g. food, transport, bills, shopping, health, fun, other' }, note: { type: 'string' }, date: { type: 'string', description: 'ISO date, default today' } }, required: ['amount', 'category'] } },
  { name: 'spending_summary', description: 'Summarise the user\'s spending by category for a period.',
    parameters: { type: 'object', properties: { days: { type: 'number', description: 'How many past days, default 30' } } } },
  { name: 'request_approval', description: 'Before doing anything that acts in the world on the user\'s behalf (sending an email or message, buying, booking, paying, posting), prepare it and ask for approval. Never claim it was done; it waits for the user to tap Approve.',
    parameters: { type: 'object', properties: {
      kind: { type: 'string', enum: ['email', 'message', 'purchase', 'booking', 'payment', 'post', 'other'] },
      title: { type: 'string', description: 'Short summary shown on the card' },
      to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string', description: 'Full draft text or details' },
      amount: { type: 'number' } }, required: ['kind', 'title', 'body'] } },
];

function runTool(u, name, a) {
  a = a || {};
  switch (name) {
    case 'remember': {
      const m = { id: id(), text: String(a.fact || '').slice(0, 500), at: now() };
      if (!m.text) return { error: 'empty fact' };
      u.memory.push(m); return { saved: m };
    }
    case 'forget': {
      const n = u.memory.length; u.memory = u.memory.filter(m => m.id !== a.memory_id);
      return { deleted: n !== u.memory.length };
    }
    case 'create_task': {
      let due = null;
      if (a.due) { const d = new Date(a.due); if (!isNaN(d)) due = d.toISOString(); }
      const t = { id: id(), title: String(a.title).slice(0, 200), notes: a.notes || '', due, done: false, notified: false, at: now() };
      u.tasks.push(t); return { created: t };
    }
    case 'list_tasks':
      return { tasks: u.tasks.filter(t => a.include_done || !t.done) };
    case 'complete_task': {
      const t = u.tasks.find(t => t.id === a.task_id); if (!t) return { error: 'no such task' };
      t.done = true; return { done: t };
    }
    case 'log_expense': {
      const e = { id: id(), amount: Math.round(+a.amount * 100) / 100, category: String(a.category || 'other').toLowerCase(), note: a.note || '', date: (a.date || now()).slice(0, 10) };
      if (!(e.amount > 0)) return { error: 'amount must be positive' };
      u.expenses.push(e); return { logged: e, currency: u.settings.currency };
    }
    case 'spending_summary':
      return summary(u, +a.days || 30);
    case 'request_approval': {
      const p = { id: id(), kind: a.kind || 'other', title: a.title, to: a.to || '', subject: a.subject || '', body: a.body || '', amount: a.amount ?? null, status: 'pending', at: now() };
      u.approvals.push(p); return { approval_card_shown: p.id, status: 'waiting for the user to approve' };
    }
  }
  return { error: 'unknown tool' };
}

function summary(u, days) {
  const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const by = {}; let total = 0;
  for (const e of u.expenses) if (e.date >= from) { by[e.category] = (by[e.category] || 0) + e.amount; total += e.amount; }
  for (const k in by) by[k] = Math.round(by[k] * 100) / 100;
  return { days, currency: u.settings.currency, total: Math.round(total * 100) / 100, by_category: by };
}

function systemPrompt(u) {
  const open = u.tasks.filter(t => !t.done).slice(-30);
  const pend = u.approvals.filter(p => p.status === 'pending');
  return [
    `You are Aria, ${u.name}'s personal AI agent. You don't just answer — you get things done: keep track of their life, remember what matters, manage to-dos and reminders, track spending, and prepare emails, messages, bookings and purchases for their approval.`,
    `Talk like a capable friend texting: warm, short, plain. Use the user's language. Use markdown lists only when they help.`,
    `Rules: When the user shares a lasting fact about themselves, save it with remember. When they mention something to do or a time, create a task. When they mention spending, log it. For any action in the world (send, buy, book, pay, post), use request_approval with a complete draft, then tell them it is waiting for their tap. Never pretend you sent, bought or booked something. If you need a detail (recipient, date, amount), ask one short question.`,
    `Now: ${new Date().toLocaleString('en-GB', { timeZone: u.settings.timezone, dateStyle: 'full', timeStyle: 'short' })} (${u.settings.timezone}). Currency: ${u.settings.currency}.`,
    `What you know about ${u.name} (memory, with ids):\n${u.memory.map(m => `- [${m.id}] ${m.text}`).join('\n') || '- nothing yet'}`,
    `Open tasks:\n${open.map(t => `- [${t.id}] ${t.title}${t.due ? ' (due ' + t.due + ')' : ''}`).join('\n') || '- none'}`,
    pend.length ? `Waiting for approval: ${pend.map(p => p.title).join('; ')}` : '',
  ].filter(Boolean).join('\n\n');
}

const stripThink = s => String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();

async function callModel(messages) {
  const r = await fetch(MM_BASE + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + MM_KEY },
    body: JSON.stringify({ model: MM_MODEL, messages, tools: TOOLS.map(f => ({ type: 'function', function: f })), tool_choice: 'auto', temperature: 0.7 }),
  });
  const txt = await r.text();
  let j; try { j = JSON.parse(txt); } catch (e) { throw new Error('MiniMax returned ' + r.status + ': ' + txt.slice(0, 200)); }
  if (!r.ok || j.error || (j.base_resp && j.base_resp.status_code)) {
    throw new Error('MiniMax error: ' + JSON.stringify(j.error || j.base_resp || j).slice(0, 300));
  }
  return j.choices[0].message;
}

// Runs the agent on a chat. Returns the list of new UI events (actions + reply).
async function agent(u, chat, userText) {
  chat.messages.push({ role: 'user', content: userText, at: now() });
  const events = [];
  if (!MM_KEY) {
    const reply = 'I\'m not connected to my AI brain yet: the server needs MINIMAX_API_KEY set. Everything else (tasks, memory, money, approvals) works from the side panel.';
    chat.messages.push({ role: 'assistant', content: reply, at: now() });
    return [{ type: 'reply', text: reply }];
  }
  // Model context: system + last 30 chat turns (text only) + this turn's tool traffic.
  const hist = chat.messages.slice(-30).filter(m => m.role === 'user' || m.role === 'assistant')
    .map(m => ({ role: m.role, content: m.content }));
  const msgs = [{ role: 'system', content: systemPrompt(u) }, ...hist];
  for (let step = 0; step < MAX_STEPS; step++) {
    const m = await callModel(msgs);
    const calls = m.tool_calls || [];
    if (!calls.length) {
      const reply = stripThink(m.content) || 'Done.';
      chat.messages.push({ role: 'assistant', content: reply, at: now() });
      events.push({ type: 'reply', text: reply });
      return events;
    }
    msgs.push({ role: 'assistant', content: m.content || '', tool_calls: calls });
    for (const c of calls) {
      let args = {}; try { args = JSON.parse(c.function.arguments || '{}'); } catch (e) {}
      const out = runTool(u, c.function.name, args);
      events.push({ type: 'action', tool: c.function.name, args, result: out });
      chat.messages.push({ role: 'action', tool: c.function.name, args, at: now() });
      msgs.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(out) });
    }
  }
  const reply = 'I did a few steps but ran out of room to finish. Tell me what to do next.';
  chat.messages.push({ role: 'assistant', content: reply, at: now() });
  events.push({ type: 'reply', text: reply });
  return events;
}

// ---------- background: reminders keep working after the app is closed ----------
function inbox(u) {
  let c = Object.values(u.chats).find(c => c.inbox);
  if (!c) { c = { id: id(), title: 'From Aria', inbox: true, messages: [], updated: now() }; u.chats[c.id] = c; }
  return c;
}
setInterval(() => {
  const t0 = Date.now(); let changed = false;
  for (const u of Object.values(db.users)) {
    for (const t of u.tasks) {
      if (t.done || t.notified || !t.due || Date.parse(t.due) > t0) continue;
      t.notified = true; changed = true;
      const text = `⏰ Reminder: **${t.title}**${t.notes ? ' — ' + t.notes : ''}`;
      const c = inbox(u); c.messages.push({ role: 'assistant', content: text, at: now() }); c.updated = now();
      u.notifications.push({ id: id(), text: t.title, at: now(), read: false });
    }
  }
  if (changed) save();
}, 20000);

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
function body(req) {
  return new Promise((ok, bad) => {
    let s = ''; req.on('data', d => { s += d; if (s.length > 1e6) req.destroy(); });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } });
  });
}
function chatMeta(c) { return { id: c.id, title: c.title, inbox: !!c.inbox, updated: c.updated }; }
function state(u) {
  return {
    name: u.name, settings: u.settings, memory: u.memory,
    tasks: u.tasks.filter(t => !t.done || Date.now() - Date.parse(t.at) < 7 * 864e5),
    expenses: u.expenses.slice(-50).reverse(), money: summary(u, 30),
    approvals: u.approvals.slice(-30).reverse(),
    notifications: u.notifications.filter(n => !n.read),
    chats: Object.values(u.chats).sort((a, b) => b.updated.localeCompare(a.updated)).map(chatMeta),
    ai: !!MM_KEY,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p.startsWith('/api/')) {
      const b = req.method === 'POST' ? await body(req) : {};
      if (p === '/api/health') return send(res, 200, { ok: true, ai: !!MM_KEY, model: MM_MODEL });
      if (p === '/api/register' || p === '/api/login') {
        const name = String(b.name || '').trim().toLowerCase(), pw = String(b.password || '');
        if (!/^[a-z0-9_.-]{3,24}$/.test(name) || pw.length < 6) return send(res, 400, { error: 'Username 3-24 letters/numbers, password at least 6 characters' });
        if (p === '/api/register') {
          if (db.users[name]) return send(res, 409, { error: 'That username is taken' });
          db.users[name] = newUser(name, pw); save();
          return send(res, 200, { token: db.users[name].token });
        }
        const u = db.users[name];
        if (!u || hash(pw, u.salt) !== u.pass) return send(res, 401, { error: 'Wrong username or password' });
        return send(res, 200, { token: u.token });
      }
      const u = userByToken(req);
      if (!u) return send(res, 401, { error: 'Please sign in' });
      if (p === '/api/state') return send(res, 200, state(u));
      if (p === '/api/settings' && req.method === 'POST') {
        if (b.currency) u.settings.currency = String(b.currency).slice(0, 3).toUpperCase();
        if (b.timezone) { try { new Date().toLocaleString('en', { timeZone: b.timezone }); u.settings.timezone = b.timezone; } catch (e) {} }
        save(); return send(res, 200, state(u));
      }
      let m;
      if (p === '/api/chats' && req.method === 'POST') {
        const c = { id: id(), title: 'New chat', messages: [], updated: now() }; u.chats[c.id] = c; save();
        return send(res, 200, chatMeta(c));
      }
      if ((m = p.match(/^\/api\/chats\/(\w+)$/))) {
        const c = u.chats[m[1]]; if (!c) return send(res, 404, { error: 'No such chat' });
        if (req.method === 'DELETE') { delete u.chats[c.id]; save(); return send(res, 200, { ok: true }); }
        return send(res, 200, { ...chatMeta(c), messages: c.messages });
      }
      if ((m = p.match(/^\/api\/chats\/(\w+)\/send$/))) {
        const c = u.chats[m[1]]; if (!c) return send(res, 404, { error: 'No such chat' });
        const text = String(b.text || '').trim().slice(0, 8000); if (!text) return send(res, 400, { error: 'Empty message' });
        if (c.title === 'New chat') c.title = text.slice(0, 40);
        c.updated = now();
        let events;
        try { events = await agent(u, c, text); }
        catch (e) {
          console.error(e.message);
          const reply = 'Sorry, I couldn\'t reach my AI just now. Please try again in a moment.';
          c.messages.push({ role: 'assistant', content: reply, at: now(), error: true });
          events = [{ type: 'reply', text: reply, error: e.message.slice(0, 200) }];
        }
        c.updated = now(); save();
        return send(res, 200, { events, state: state(u) });
      }
      if ((m = p.match(/^\/api\/memory\/(\w+)$/)) && req.method === 'DELETE') {
        u.memory = u.memory.filter(x => x.id !== m[1]); save(); return send(res, 200, state(u));
      }
      if (p === '/api/memory' && req.method === 'POST') {
        runTool(u, 'remember', { fact: b.text }); save(); return send(res, 200, state(u));
      }
      if (p === '/api/tasks' && req.method === 'POST') {
        runTool(u, 'create_task', b); save(); return send(res, 200, state(u));
      }
      if ((m = p.match(/^\/api\/tasks\/(\w+)$/))) {
        const t = u.tasks.find(t => t.id === m[1]); if (!t) return send(res, 404, { error: 'No such task' });
        if (req.method === 'DELETE') u.tasks = u.tasks.filter(x => x !== t); else t.done = !!b.done;
        save(); return send(res, 200, state(u));
      }
      if ((m = p.match(/^\/api\/expenses\/(\w+)$/)) && req.method === 'DELETE') {
        u.expenses = u.expenses.filter(x => x.id !== m[1]); save(); return send(res, 200, state(u));
      }
      if ((m = p.match(/^\/api\/approvals\/(\w+)$/)) && req.method === 'POST') {
        const a = u.approvals.find(x => x.id === m[1]); if (!a) return send(res, 404, { error: 'No such approval' });
        if (a.status !== 'pending') return send(res, 409, { error: 'Already ' + a.status });
        if (b.body != null) a.body = String(b.body);
        a.status = b.approve ? 'approved' : 'declined'; a.decided = now();
        save(); return send(res, 200, state(u));
      }
      if (p === '/api/notifications/read' && req.method === 'POST') {
        u.notifications.forEach(n => n.read = true); save(); return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'Not found' });
    }
    let f = path.normalize(path.join(__dirname, 'public', p === '/' ? 'index.html' : p));
    if (!f.startsWith(path.join(__dirname, 'public'))) return send(res, 403, { error: 'no' });
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(__dirname, 'public', 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    console.error(e); send(res, 500, { error: 'Server error' });
  }
});
server.listen(PORT, () => console.log(`Aria on :${PORT} — AI ${MM_KEY ? 'on (' + MM_MODEL + ')' : 'OFF: set MINIMAX_API_KEY'}`));
