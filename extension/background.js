// Aria helper: asks the Aria server for commands and runs them in this Chrome.
// Aria works in its own Chrome window so your tabs are left alone; that window uses your sign-ins.

let looping = false;

async function cfg() { return chrome.storage.local.get(['server', 'token', 'user']); }
async function setStatus(s) { await chrome.storage.local.set({ status: s, statusAt: Date.now() }); }

async function loop() {
  if (looping) return; looping = true;
  try {
    for (;;) {
      const { server, token } = await cfg();
      if (!server || !token) break;
      let cmd = null;
      try {
        const r = await fetch(server + '/api/agent/next', { headers: { Authorization: 'Device ' + token } });
        if (r.status === 401) { await chrome.storage.local.remove(['token', 'user']); await setStatus('Disconnected by Aria. Pair again.'); break; }
        const j = await r.json(); cmd = j.cmd;
        await setStatus('Connected');
      } catch (e) { await setStatus('Can\'t reach Aria, retrying…'); await sleep(5000); continue; }
      if (!cmd) continue;
      let out;
      try { out = await run(cmd); } catch (e) { out = { error: String(e && e.message || e) }; }
      try { await fetch(server + '/api/agent/result', { method: 'POST', headers: { Authorization: 'Device ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: cmd.id, result: out }) }); } catch (e) {}
    }
  } finally { looping = false; }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

chrome.alarms.create('aria-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => loop());
chrome.runtime.onStartup.addListener(() => loop());
chrome.runtime.onInstalled.addListener(() => loop());
chrome.runtime.onMessage.addListener((m, _s, reply) => { if (m === 'start') { loop(); reply(true); } });
loop();

// ---------- Aria's working tab ----------
async function ariaTab(create = true) {
  const { tabId } = await chrome.storage.session.get('tabId');
  if (tabId) { try { const t = await chrome.tabs.get(tabId); if (t) return t; } catch (e) {} }
  if (!create) return null;
  const w = await chrome.windows.create({ url: 'about:blank', focused: false, width: 1280, height: 900, state: 'normal' });
  const t = w.tabs[0];
  await chrome.storage.session.set({ tabId: t.id });
  return t;
}

function waitLoad(tabId, ms = 15000) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(on); clearTimeout(t); setTimeout(resolve, 700); };
    const on = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(on);
  });
}

// Runs inside the page: numbers every visible link/button/field and returns the page text.
function snapshotInPage() {
  document.querySelectorAll('[data-aria-n]').forEach(e => e.removeAttribute('data-aria-n'));
  const els = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [contenteditable=true]')];
  const out = []; let n = 0;
  for (const e of els) {
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    if (r.width < 2 || r.height < 2 || s.visibility === 'hidden' || s.display === 'none') continue;
    n++; e.setAttribute('data-aria-n', n);
    const tag = e.tagName.toLowerCase();
    const label = (e.getAttribute('aria-label') || e.innerText || e.value || e.placeholder || e.title || e.alt || e.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const kind = tag === 'a' ? 'link' : tag === 'input' ? 'input:' + (e.type || 'text') : tag === 'select' ? 'dropdown' : tag === 'textarea' ? 'textbox' : e.getAttribute('role') || tag;
    out.push(n + ' [' + kind + '] ' + label + (tag === 'a' && e.href && !e.href.startsWith('javascript') ? ' -> ' + e.href.slice(0, 100) : ''));
    if (n >= 120) break;
  }
  const text = (document.body ? document.body.innerText : '').replace(/\n\s*\n+/g, '\n').trim();
  return { url: location.href, title: document.title, text: text.slice(0, 6000), truncated: text.length > 6000, elements: out.join('\n') };
}

function clickInPage(n) {
  const e = document.querySelector('[data-aria-n="' + n + '"]'); if (!e) return 'missing';
  e.scrollIntoView({ block: 'center' }); e.click(); return 'ok';
}

function typeInPage(n, text) {
  const e = document.querySelector('[data-aria-n="' + n + '"]'); if (!e) return 'missing';
  const ac = (e.getAttribute('autocomplete') || '').toLowerCase();
  if (e.type === 'password' || /^cc-|one-time-code/.test(ac)) return 'blocked';
  e.scrollIntoView({ block: 'center' }); e.focus();
  if (e.isContentEditable) e.textContent = text;
  else {
    const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : e.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, text);
  }
  e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
}

function submitInPage(n) {
  const e = document.querySelector('[data-aria-n="' + n + '"]'); if (!e) return 'missing';
  const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true };
  e.dispatchEvent(new KeyboardEvent('keydown', opts)); e.dispatchEvent(new KeyboardEvent('keypress', opts)); e.dispatchEvent(new KeyboardEvent('keyup', opts));
  if (e.form) { if (e.form.requestSubmit) e.form.requestSubmit(); else e.form.submit(); }
  return 'ok';
}

async function inPage(tabId, func, args = []) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return r && r.result;
}

async function look(tab, extra = {}) {
  let snap;
  try { snap = await inPage(tab.id, snapshotInPage); } catch (e) { snap = { url: tab.url, title: tab.title, error: 'Chrome does not allow reading this page.' }; }
  let screenshot = null;
  try { const t = await chrome.tabs.get(tab.id); screenshot = await chrome.tabs.captureVisibleTab(t.windowId, { format: 'jpeg', quality: 60 }); } catch (e) {}
  return { ...extra, ...snap, screenshot };
}

function safeUrl(u) {
  u = String(u || '').trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) && !/^https?:\/\//i.test(u)) throw new Error('Only http and https pages can be opened');
  return /^https?:\/\//i.test(u) ? u : 'https://' + u;
}

async function run(cmd) {
  const a = cmd.args || {};
  chrome.action.setBadgeText({ text: 'ON' }); chrome.action.setBadgeBackgroundColor({ color: '#1f6f6a' });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 8000);
  if (cmd.action === 'ping') return { ok: true, ua: navigator.userAgent };
  if (cmd.action === 'open') {
    const tab = await ariaTab(); const url = safeUrl(a.url);
    const wait = waitLoad(tab.id); await chrome.tabs.update(tab.id, { url }); await wait;
    return look(tab);
  }
  const tab = await ariaTab(cmd.action !== 'read');
  if (!tab) return { error: 'No page open yet. Use open first.' };
  if (cmd.action === 'read') return look(tab);
  if (cmd.action === 'click') {
    const wait = waitLoad(tab.id, 6000);
    const r = await inPage(tab.id, clickInPage, [Number(a.n)]);
    if (r === 'missing') return { error: 'No element ' + a.n + ' on the page. Read the page again.' };
    await wait; return look(tab, { clicked: Number(a.n) });
  }
  if (cmd.action === 'type') {
    const r = await inPage(tab.id, typeInPage, [Number(a.n), String(a.text || '')]);
    if (r === 'missing') return { error: 'No element ' + a.n + ' on the page. Read the page again.' };
    if (r === 'blocked') return { error: 'That is a password or card field. Aria never types those; ask the user to do it.' };
    if (a.submit) { const wait = waitLoad(tab.id, 6000); await inPage(tab.id, submitInPage, [Number(a.n)]); await wait; }
    return look(tab, { typed_into: Number(a.n), submitted: !!a.submit });
  }
  if (cmd.action === 'scroll') { await inPage(tab.id, d => window.scrollBy(0, d === 'up' ? -700 : 700), [a.direction]); await sleep(400); return look(tab); }
  if (cmd.action === 'back') { const wait = waitLoad(tab.id, 6000); await chrome.tabs.goBack(tab.id).catch(() => {}); await wait; return look(tab); }
  if (cmd.action === 'show') { const t = await chrome.tabs.get(tab.id); await chrome.windows.update(t.windowId, { focused: true }); return { shown: true }; }
  return { error: 'Unknown action ' + cmd.action };
}
