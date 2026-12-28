// Calendar feed: turn on, a task with a due time shows up in the .ics, someone else's token does not work, turn off.
const { spawn } = require('child_process'), path = require('path'), fs = require('fs');
const PORT = 3977, B = 'http://localhost:' + PORT, D = '/tmp/aria-cal'; fs.rmSync(D, { recursive: true, force: true });
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: D, PUBLIC_URL: B }, stdio: 'ignore' });
let P = 0, F = 0; const ok = (c, m) => { c ? P++ : F++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const api = async (p, b, t) => { const r = await fetch(B + '/api' + p, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
setTimeout(async () => { try {
  const reg = await api('/register', { name: 'calu' + Date.now() % 1e6, password: 'goodpass123', email: 'c@t.dev' }); const T = reg.j.token; ok(!!T, 'register');
  let r = await api('/state', null, T); ok(r.j.cal === null, 'feed off by default');
  r = await api('/tasks', { title: 'Call the dentist, Monday', due: new Date(Date.now() + 2 * 864e5).toISOString() }, T); ok(r.s === 200, 'task with a due time: ' + r.s);
  r = await api('/calendar', {}, T); const url = r.j.cal; ok(/\/cal\/[\w-]{20,}\.ics$/.test(url || ''), 'feed on: ' + url);
  const ics = await (await fetch(url)).text(); ok(/BEGIN:VCALENDAR[\s\S]*SUMMARY:Call the dentist\\, Monday[\s\S]*BEGIN:VALARM/.test(ics), 'task is in the feed with an alert');
  ok((await fetch(B + '/cal/' + 'x'.repeat(24) + '.ics')).status === 404, 'wrong token: 404');
  r = await api('/calendar', { off: true }, T); ok(r.j.cal === null && (await fetch(url)).status === 404, 'feed off: old link stops working');
} catch (e) { console.error(e); F++; } srv.kill(); console.log(`\n${P} passed, ${F} failed`); process.exit(F ? 1 : 0); }, 1200);
