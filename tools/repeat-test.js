// Repeating reminders: fire, then come back at the same time the next day.
const { spawn } = require('child_process'), fs = require('fs');
const PORT = 3963, B = 'http://127.0.0.1:' + PORT; let pass = 0, fail = 0; const ok = (c, m, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 300))); };
fs.rmSync('/tmp/ariarep', { recursive: true, force: true });
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, DATA_DIR: '/tmp/ariarep', PUBLIC_URL: B }, stdio: 'ignore' });
const j = async (p, b, t) => { const r = await fetch(B + '/api' + p, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => { await wait(900);
  const T = (await j('/register', { name: 'rep', password: 'secret1', email: 'rep@x.com' })).d.token;
  const due = new Date(Date.now() + 2000).toISOString();
  let r = await j('/tasks', { title: 'Take vitamins', due, repeat: 'daily' }, T); const t0 = r.d.tasks.find(t => t.title === 'Take vitamins'); ok(t0 && t0.repeat === 'daily', 'repeating task saved', r.d.tasks);
  r = await j('/tasks', { title: 'No time', repeat: 'daily' }, T); ok(!r.d.tasks.find(t => t.title === 'No time').repeat, 'repeat needs a time');
  await wait(23000); r = await j('/state', null, T); const t1 = r.d.tasks.find(t => t.id === t0.id);
  ok(t1 && !t1.done && !t1.notified && Math.abs(Date.parse(t1.due) - Date.parse(due) - 864e5) < 1000, 'after it fires it moves to the same time tomorrow', t1);
  ok(JSON.stringify(r.d).includes('Take vitamins'), 'reminder delivered');
  console.log(`\n${pass} passed, ${fail} failed`); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
