// "Your own Chrome": a small Chrome extension (see /extension) that the user installs once and pairs
// with a code from Settings. It long-polls this server for commands and runs them in the user's real
// Chrome, where they are already signed in. This module keeps the command queues.
const crypto = require('crypto');

const ONLINE_MS = 70e3;              // a helper that polled within this window counts as online
const POLL_MS = 25e3;                // how long one long-poll waits
const queues = new Map();            // user -> [cmd]
const waiters = new Map();           // user -> [resolve]
const results = new Map();           // cmd id -> {resolve, timer}

function devices(u) { return (u.devices = u.devices || []); }
function online(u) { return devices(u).find(d => Date.now() - (d.seen || 0) < ONLINE_MS) || null; }

function pairingCode(u) {
  const code = String(crypto.randomInt(100000, 1000000));
  u.pairing = { code, exp: Date.now() + 10 * 60e3 };
  return code;
}

function pair(db, code, name) {
  code = String(code || '').replace(/\D/g, '');
  const u = Object.values(db.users).find(x => x.pairing && x.pairing.code === code && x.pairing.exp > Date.now());
  if (!u) return null;
  delete u.pairing;
  const d = { id: crypto.randomBytes(6).toString('hex'), token: crypto.randomBytes(24).toString('hex'), name: String(name || 'Chrome').slice(0, 40), added: new Date().toISOString(), seen: Date.now() };
  devices(u).push(d);
  return { u, d };
}

function byDeviceToken(db, req) {
  const t = (req.headers.authorization || '').replace(/^Device\s+/, '');
  if (!t) return null;
  for (const u of Object.values(db.users)) { const d = (u.devices || []).find(x => x.token === t); if (d) return { u, d }; }
  return null;
}

// Long-poll: resolve with the next command for this user, or null after POLL_MS.
function next(u, d) {
  d.seen = Date.now();
  const q = queues.get(u.name) || [];
  if (q.length) return Promise.resolve(q.shift());
  return new Promise(resolve => {
    const list = waiters.get(u.name) || []; waiters.set(u.name, list);
    const done = cmd => { clearTimeout(t); const i = list.indexOf(done); if (i >= 0) list.splice(i, 1); d.seen = Date.now(); resolve(cmd); };
    const t = setTimeout(() => done(null), POLL_MS);
    list.push(done);
  });
}

function result(id, value) {
  const r = results.get(id); if (!r) return false;
  results.delete(id); clearTimeout(r.timer); r.resolve(value); return true;
}

// Send a command to the user's own Chrome and wait for the answer.
function run(u, action, args, ms = 60e3) {
  if (!online(u)) return Promise.resolve({ error: 'Your own Chrome is not connected. Install the Aria helper from Settings → Your own Chrome, and keep Chrome open.' });
  const cmd = { id: crypto.randomBytes(8).toString('hex'), action, args: args || {} };
  return new Promise(resolve => {
    const timer = setTimeout(() => { results.delete(cmd.id); resolve({ error: 'Your Chrome did not answer in time. Is it open and awake?' }); }, ms);
    results.set(cmd.id, { resolve, timer });
    const w = waiters.get(u.name);
    if (w && w.length) w[0](cmd);
    else { const q = queues.get(u.name) || []; q.push(cmd); queues.set(u.name, q); }
  });
}

module.exports = { pairingCode, pair, byDeviceToken, next, result, run, online, devices };
