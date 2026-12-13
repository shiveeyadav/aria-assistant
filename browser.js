// Aria's own Chrome: a real headless Chromium on the server, driven over the Chrome DevTools Protocol.
// No packages: uses Node's built-in WebSocket (Node 22+). One browser process; each user gets their own
// browser context (separate cookies and sign-ins) and every request is checked by netguard.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const netguard = require('./netguard');

const CANDIDATES = [process.env.CHROME_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
const CHROME = CANDIDATES.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
const IDLE_MS = 15 * 60e3;

let proc = null, ws = null, ready = null, seq = 0, profDir = null;
const waiting = new Map(), listeners = new Set(), tabs = new Map(); // user -> {target, session, used}

// Every request the pages make (navigation, redirects, iframes, scripts, fetch) is paused and only let
// through to public internet addresses, so a page cannot make Aria's browser reach the server's network.
listeners.add(async msg => {
  try {
    if (msg.method === 'Fetch.requestPaused') {
      const ok = await netguard.urlAllowed(msg.params.request.url);
      await cdp(ok ? 'Fetch.continueRequest' : 'Fetch.failRequest', ok ? { requestId: msg.params.requestId } : { requestId: msg.params.requestId, errorReason: 'AccessDenied' }, msg.sessionId);
    } else if (msg.method === 'Target.attachedToTarget' && msg.sessionId) {
      await guardSession(msg.params.sessionId).catch(() => {});
      await cdp('Runtime.runIfWaitingForDebugger', {}, msg.params.sessionId).catch(() => {});
    }
  } catch (e) {}
});
async function guardSession(sessionId) {
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
  await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId).catch(() => {});
}

function available() { return !!CHROME && typeof WebSocket === 'function'; }

function start(dataDir) {
  if (ready) return ready;
  ready = new Promise((ok, bad) => {
    if (!available()) return bad(new Error('No Chrome on this server'));
    // Fresh profile in /tmp each launch: a profile left on the persistent disk by an old container is locked and makes Chrome quit.
    const prof = profDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'aria-chrome-'));
    // Never run the browser as root: if the server runs as root, drop Chromium to the unprivileged
    // 'node' user (uid 1000 in the Node images), so a compromised page cannot act as root.
    const opts = { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, HOME: prof } };
    if (process.getuid && process.getuid() === 0) {
      const uid = +(process.env.CHROME_UID || 1000);
      fs.chownSync(prof, uid, uid); Object.assign(opts, { uid, gid: uid });
    }
    proc = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-port=0', '--window-size=1280,900', '--lang=en-GB', `--user-data-dir=${prof}`, 'about:blank'], opts);
    let buf = '', done = false;
    const timer = setTimeout(() => { if (!done) { done = true; bad(new Error('Chrome did not start')); stop(); } }, 20000);
    proc.stderr.on('data', d => {
      buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m && !done) {
        done = true; clearTimeout(timer);
        ws = new WebSocket(m[1]);
        ws.onopen = () => ok();
        ws.onerror = e => bad(new Error('Chrome connection failed'));
        ws.onclose = () => { stop(); };
        ws.onmessage = ev => {
          const msg = JSON.parse(ev.data);
          if (msg.id && waiting.has(msg.id)) { const w = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? w.bad(new Error(msg.error.message)) : w.ok(msg.result); }
          else for (const l of listeners) l(msg);
        };
      }
    });
    proc.on('exit', () => stop());
  });
  ready.catch(() => { ready = null; });
  return ready;
}

function stop() {
  try { proc && proc.kill('SIGKILL'); } catch (e) {}
  try { ws && ws.close(); } catch (e) {}
  if (profDir) { const d = profDir; profDir = null; setTimeout(() => fs.rm(d, { recursive: true, force: true }, () => {}), 2000); }
  proc = null; ws = null; ready = null; tabs.clear();
  for (const w of waiting.values()) w.bad(new Error('Browser closed')); waiting.clear();
}

function cdp(method, params = {}, sessionId, ms = 30000) {
  return new Promise((ok, bad) => {
    if (!ws || ws.readyState !== 1) return bad(new Error('Browser not running'));
    const id = ++seq; const t = setTimeout(() => { waiting.delete(id); bad(new Error(method + ' timed out')); }, ms);
    waiting.set(id, { ok: r => { clearTimeout(t); ok(r); }, bad: e => { clearTimeout(t); bad(e); } });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}

async function tab(user, dataDir) {
  try { await start(dataDir); } catch (e) { stop(); await new Promise(r => setTimeout(r, 500)); await start(dataDir); }
  let t = tabs.get(user);
  if (!t) {
    // Own context per user: Aria's browser never shares cookies or sign-ins between users.
    const { browserContextId } = await cdp('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    await guardSession(sessionId);
    await cdp('Page.enable', {}, sessionId); await cdp('Runtime.enable', {}, sessionId);
    // Look like normal desktop Chrome, not 'HeadlessChrome', so fewer sites block Aria.
    const ver = (await cdp('Browser.getVersion')).product.split('/')[1] || '124.0.0.0';
    await cdp('Network.setUserAgentOverride', { userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver} Safari/537.36`, acceptLanguage: 'en-GB,en;q=0.9', platform: 'Win32' }, sessionId);
    // UK shoppers: make Amazon UK show £ prices and English even though the server is in Germany.
    for (const c of [{ name: 'i18n-prefs', value: 'GBP' }, { name: 'lc-acbuk', value: 'en_GB' }])
      await cdp('Network.setCookie', { ...c, domain: '.amazon.co.uk', path: '/', secure: true }, sessionId).catch(() => {});
    await cdp('Emulation.setTimezoneOverride', { timezoneId: 'Europe/London' }, sessionId).catch(() => {});
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    t = { targetId, sessionId, browserContextId }; tabs.set(user, t);
  }
  t.used = Date.now();
  return t;
}

setInterval(() => {
  for (const [u, t] of tabs) if (Date.now() - t.used > IDLE_MS) { cdp('Target.disposeBrowserContext', { browserContextId: t.browserContextId }).catch(() => {}); tabs.delete(u); }
  if (proc && !tabs.size) stop();
}, 60e3).unref();

const evaluate = async (t, expr) => {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, t.sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || 'page script error');
  return r.result.value;
};

async function settle(t, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await evaluate(t, 'document.readyState') === 'complete') break; } catch (e) {}
    await new Promise(r => setTimeout(r, 250));
  }
  await new Promise(r => setTimeout(r, 600));
}

// Numbers every visible link/button/field so the AI can say "click 12" or "type in 4".
const SNAPSHOT = `(() => {
  document.querySelectorAll('[data-aria-n]').forEach(e => e.removeAttribute('data-aria-n'));
  const els = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [contenteditable=true]')];
  const out = []; let n = 0;
  for (const e of els) {
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    if (r.width < 2 || r.height < 2 || s.visibility === 'hidden' || s.display === 'none') continue;
    n++; e.setAttribute('data-aria-n', n);
    const tag = e.tagName.toLowerCase();
    const label = (e.getAttribute('aria-label') || e.innerText || e.value || e.placeholder || e.title || e.alt || e.name || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    const kind = tag === 'a' ? 'link' : tag === 'input' ? 'input:' + (e.type || 'text') : tag === 'select' ? 'dropdown' : tag === 'textarea' ? 'textbox' : e.getAttribute('role') || tag;
    out.push(n + ' [' + kind + '] ' + label + (tag === 'a' && e.href && !e.href.startsWith('javascript') ? ' -> ' + e.href.slice(0, 100) : ''));
    if (n >= 120) break;
  }
  const text = (document.body ? document.body.innerText : '').replace(/\\n\\s*\\n+/g, '\\n').trim();
  return { url: location.href, title: document.title, text: text.slice(0, 6000), truncated: text.length > 6000, elements: out };
})()`;

async function snapshot(t) { return evaluate(t, SNAPSHOT); }

async function shot(t, dataDir, user) {
  const { data } = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 70, optimizeForSpeed: true }, t.sessionId, 15000);
  const dir = path.join(dataDir, 'shots'); fs.mkdirSync(dir, { recursive: true });
  const name = user + '-' + crypto.randomBytes(16).toString('hex') + '.jpg';
  fs.writeFileSync(path.join(dir, name), Buffer.from(data, 'base64'));
  // keep the last 40 screenshots per user
  const mine = fs.readdirSync(dir).filter(f => f.startsWith(user + '-')).map(f => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
  for (const x of mine.slice(40)) try { fs.unlinkSync(path.join(dir, x.f)); } catch (e) {}
  return '/api/shots/' + name;
}

function safeUrl(u) {
  u = String(u).trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^https?:\/\//i.test(u)) throw new Error('Only http and https pages can be opened');
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  const h = new URL(u).hostname;
  if (process.env.BROWSER_ALLOW_LOCAL === '1') return u; // tests only
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/.test(h) || h.endsWith('.internal') || h.endsWith('.local')) throw new Error('That address is not allowed');
  return u;
}
async function checkedUrl(u) {
  u = safeUrl(u);
  if (!(await netguard.urlAllowed(u))) throw new Error('That address is not allowed (only public websites)');
  return u;
}

async function result(t, dataDir, user, extra = {}) {
  const s = await snapshot(t);
  // A heavy page can be slow to paint; a missing screenshot should never fail the step.
  let screenshot = null;
  try { screenshot = await shot(t, dataDir, user); } catch (e) { try { screenshot = await shot(t, dataDir, user); } catch (e2) {} }
  return { ...extra, ...s, ...(screenshot ? { screenshot } : { screenshot_note: 'page was too slow to capture' }) };
}

async function open(user, dataDir, url) {
  url = await checkedUrl(url); const t = await tab(user, dataDir);
  await cdp('Page.navigate', { url }, t.sessionId); await settle(t);
  return result(t, dataDir, user);
}
async function click(user, dataDir, n) {
  const t = await tab(user, dataDir);
  const ok = await evaluate(t, `(() => { const e = document.querySelector('[data-aria-n="${+n}"]'); if (!e) return false; e.scrollIntoView({block:'center'}); e.click(); return true; })()`);
  if (!ok) return { error: 'No element ' + n + ' on the page. Take a fresh look with browser_read.' };
  await settle(t, 6000);
  return result(t, dataDir, user, { clicked: +n });
}
async function type(user, dataDir, n, text, submit) {
  const t = await tab(user, dataDir);
  const ok = await evaluate(t, `(() => { const e = document.querySelector('[data-aria-n="${+n}"]'); if (!e) return false; e.scrollIntoView({block:'center'}); e.focus();
    if (e.isContentEditable) { e.textContent = ${JSON.stringify(String(text))}; }
    else { const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : e.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(String(text))}); }
    e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})); return true; })()`);
  if (!ok) return { error: 'No element ' + n + ' on the page. Take a fresh look with browser_read.' };
  if (submit) {
    for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined }, t.sessionId);
    await settle(t, 6000);
  }
  return result(t, dataDir, user, { typed_into: +n, submitted: !!submit });
}
async function read(user, dataDir) { const t = await tab(user, dataDir); return result(t, dataDir, user); }
async function scroll(user, dataDir, dir) {
  const t = await tab(user, dataDir);
  await evaluate(t, `window.scrollBy(0, ${dir === 'up' ? -700 : 700})`); await new Promise(r => setTimeout(r, 400));
  return result(t, dataDir, user, { scrolled: dir === 'up' ? 'up' : 'down' });
}
async function back(user, dataDir) {
  const t = await tab(user, dataDir); await evaluate(t, 'history.back()'); await settle(t);
  return result(t, dataDir, user);
}

module.exports = { available, open, click, type, read, scroll, back, stop };
