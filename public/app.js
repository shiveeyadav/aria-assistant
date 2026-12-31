const $ = s => document.querySelector(s);
let token = localStorage.getItem('aria_token') || '';
let S = null, chatId = null, busy = false, registering = false;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function md(s) {
  const lines = esc(s).split('\n'); let out = '', list = null;
  const inline = t => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\W)\*(\S.*?)\*(?=\W|$)/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  for (const l of lines) {
    const m = l.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)/);
    if (m) { const t = m[1] ? 'ol' : 'ul'; if (list !== t) { if (list) out += `</${list}>`; out += `<${t}>`; list = t; } out += `<li>${inline(m[2])}</li>`; continue; }
    if (list) { out += `</${list}>`; list = null; }
    if (l.trim()) out += `<p>${inline(l.replace(/^#+\s*/, ''))}</p>`;
  }
  if (list) out += `</${list}>`;
  return out;
}
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hidden'), 3500); }

async function api(path, opts = {}) {
  const r = await fetch('/api' + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('/login') && !path.startsWith('/register')) { logout(); throw new Error(j.error); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}

// ---------- auth ----------
$('#aSwitch').onclick = () => { registering = !registering; $('#aEmail').classList.toggle('hidden', !registering); $('#aEmail').required = registering; $('#aName').placeholder = registering ? 'Username' : 'Username or e-mail'; $('#aBtn').textContent = registering ? 'Create account' : 'Sign in'; $('#aSwitch').textContent = registering ? 'Have an account? Sign in' : 'New here? Create an account'; $('#aErr').textContent = ''; };
$('#authForm').onsubmit = async e => {
  e.preventDefault(); $('#aErr').textContent = '';
  if (resetT) { try { const j = await api('/reset', { body: { t: resetT, password: $('#aPass').value } }); resetT = null; history.replaceState(null, '', '/'); token = j.token; localStorage.setItem('aria_token', token); location.reload(); } catch (err) { $('#aErr').textContent = err.message; } return; }
  try {
    const j = await api(registering ? '/register' : '/login', { body: { name: $('#aName').value, password: $('#aPass').value, email: $('#aEmail').value } });
    token = j.token; localStorage.setItem('aria_token', token); boot();
  } catch (err) { $('#aErr').textContent = err.message; }
};
$('#aForgot').onclick = async () => { const who = $('#aName').value.trim(); if (!who) { $('#aErr').textContent = 'Type your username or e-mail first, then tap Forgot password.'; return $('#aName').focus(); }
  try { const j = await api('/forgot', { body: { who } }); $('#aErr').textContent = j.email ? 'If that account has an e-mail, a reset link is on its way. Check your inbox (and spam).' : 'Password reset by e-mail is not switched on yet.'; } catch (e) { $('#aErr').textContent = e.message; } };
let resetT = location.pathname === '/reset' ? new URLSearchParams(location.search).get('t') : null;
if (resetT) { $('#aName').classList.add('hidden'); $('#aName').required = false; $('#aSwitch').classList.add('hidden'); $('#aForgot').classList.add('hidden'); $('#aPass').placeholder = 'New password (at least 6 characters)'; $('#aPass').autocomplete = 'new-password'; $('#aBtn').textContent = 'Save new password'; }
function logout() { token = ''; localStorage.removeItem('aria_token'); $('#app').classList.add('hidden'); $('#auth').classList.remove('hidden'); }
$('#logout').onclick = logout;

async function boot() {
  if (!token) return logout();
  try { S = await api('/state'); } catch (e) { return; }
  $('#auth').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#meName').textContent = S.name;
  $('#aiBadge').classList.toggle('hidden', S.ai);
  try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz && tz !== S.settings.timezone) S = await api('/settings', { body: { timezone: tz } }); } catch (e) {}
  renderSide(); renderPanel(); micSetup();
  const gq = new URLSearchParams(location.search).get('google');
  if (gq) { toast(gq === 'connected' ? 'Gmail connected' : gq); history.replaceState(null, '', '/'); showTab('settings'); }
  const first = S.chats.find(c => !c.inbox) || S.chats[0];
  if (first) openChat(first.id); else newChat();
}

// ---------- chats ----------
function renderSide() {
  $('#chatList').innerHTML = S.chats.map(c => `<a href="#" data-id="${c.id}" class="${c.id === chatId ? 'on' : ''} ${c.inbox ? 'inbox' : ''}"><span>${esc(c.title)}</span>${c.inbox ? '' : '<span class="x" data-del="' + c.id + '" title="Delete chat">×</span>'}</a>`).join('');
}
$('#chatList').onclick = async e => {
  e.preventDefault();
  const del = e.target.dataset.del;
  if (del) { if (!confirm('Delete this chat?')) return; await api('/chats/' + del, { method: 'DELETE' }); S = await api('/state'); renderSide(); if (del === chatId) { const n = S.chats[0]; n ? openChat(n.id) : newChat(); } return; }
  const a = e.target.closest('a'); if (a) { openChat(a.dataset.id); $('#app').classList.remove('show-side'); }
};
async function newChat() { const c = await api('/chats', { body: {} }); S = await api('/state'); chatId = c.id; renderSide(); renderMsgs({ messages: [], title: c.title }); }
$('#newChat').onclick = () => { newChat(); $('#app').classList.remove('show-side'); };
$('#menuBtn').onclick = () => $('#app').classList.toggle('show-side');

async function openChat(id) {
  chatId = id; renderSide();
  const c = await api('/chats/' + id); renderMsgs(c);
}
const ACT = {
  remember: a => `🧠 Remembered: ${a.fact}`, forget: () => '🧠 Forgot something', create_task: a => `✅ Added: ${a.title}${a.due ? ' · ' + when(a.due) : ''}`,
  list_tasks: () => '📋 Checked your list', complete_task: () => '✔️ Marked done', log_expense: a => `💷 Logged ${money(a.amount)} · ${a.category}`,
  spending_summary: () => '📊 Looked at your spending', request_approval: a => `✋ Needs your OK: ${a.title}`,
  web_search: a => `🔎 Searched: ${a.query}`, open_webpage: a => `📄 Read ${a.url}`, gmail_search: a => `📬 Checked Gmail: ${a.query}`, gmail_read: () => '📧 Read an email',
  mychrome_open: a => `🖥️ Opened in your Chrome: ${a.url}`, mychrome_click: a => `👆 Clicked ${a.n} in your Chrome`, mychrome_type: a => `⌨️ Typed in your Chrome${a.submit ? ' and pressed Enter' : ''}`, mychrome_read: () => '👀 Looked at your Chrome', mychrome_scroll: a => `↕️ Scrolled your Chrome ${a.direction}`, mychrome_back: () => '↩️ Back in your Chrome',
  browser_open: a => `🌐 Opened ${a.url}`, browser_click: a => `👆 Clicked ${a.n}`, browser_type: a => `⌨️ Typed "${a.text}"${a.submit ? ' and pressed Enter' : ''}`, browser_scroll: a => `↕️ Scrolled ${a.direction}`, browser_back: () => '↩️ Went back',
};
function actLine(tool, args, shot) { const f = ACT[tool]; return `<div class="act ${tool === 'request_approval' ? 'ap' : ''}">${esc(f ? f(args || {}) : tool)}</div>` + (shot ? `<a class="shot" href="${esc(shot)}" target="_blank" rel="noopener"><img src="${esc(shot)}" alt="Screenshot of the page Aria opened" loading="lazy"></a>` : ''); }
function renderMsgs(c) {
  $('#chatTitle').textContent = c.title || 'Aria';
  const box = $('#msgs');
  if (!c.messages.length) {
    box.innerHTML = `<div class="hello"><h3>Hi${S ? ' ' + esc(S.name) : ''}, what's on your plate?</h3>Tell me what you need to get done, what you spent, or something about you I should remember. I'll ask before sending or buying anything.</div>`;
    $('#starters').innerHTML = ['Any unread emails today?', 'Open bbc.co.uk and tell me the top story', 'Remind me to call mum tomorrow at 6pm', 'Help me save £500 by summer', 'Draft an email to my landlord about the broken heater'].map(s => `<button>${esc(s)}</button>`).join('');
  } else {
    $('#starters').innerHTML = '';
    box.innerHTML = c.messages.map(m => m.role === 'action' ? actLine(m.tool, m.args, m.shot) : `<div class="msg ${m.role} ${m.error ? 'err' : ''}">${m.role === 'user' ? esc(m.content).replace(/\n/g, '<br>') : md(m.content)}</div>`).join('');
  }
  box.scrollTop = box.scrollHeight;
}
$('#starters').onclick = e => { if (e.target.tagName === 'BUTTON') { $('#input').value = e.target.textContent; sendMsg(); } };

const input = $('#input');
input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; });
input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); sendMsg(); } });
$('#composer').onsubmit = e => { e.preventDefault(); sendMsg(); };

async function sendMsg() {
  const text = input.value.trim(); if (!text || busy) return;
  busy = true; $('#sendBtn').disabled = true; input.value = ''; input.style.height = 'auto'; $('#starters').innerHTML = '';
  const box = $('#msgs'); box.querySelector('.hello')?.remove();
  box.insertAdjacentHTML('beforeend', `<div class="msg user">${esc(text).replace(/\n/g, '<br>')}</div><div class="typing" id="typing">Aria is working<span>.</span><span>.</span><span>.</span></div>`);
  box.scrollTop = box.scrollHeight;
  try {
    const r = await api('/chats/' + chatId + '/send', { body: { text } });
    $('#typing')?.remove();
    for (const ev of r.events) box.insertAdjacentHTML('beforeend', ev.type === 'action' ? actLine(ev.tool, ev.args, ev.shot) : `<div class="msg assistant ${ev.error ? 'err' : ''}">${md(ev.text)}</div>`);
    if (speakNext) { speakNext = false; const last = [...r.events].reverse().find(ev => ev.type !== 'action' && !ev.error); if (last) speak(last.text); }
    S = r.state; renderSide(); renderPanel();
    $('#chatTitle').textContent = S.chats.find(c => c.id === chatId)?.title || 'Aria';
    if (r.events.some(e => e.tool === 'request_approval')) { showTab('approvals'); if (innerWidth <= 1000) toast('Something needs your OK — open Approvals'); }
  } catch (e) { $('#typing')?.remove(); toast(e.message); input.value = text; }
  busy = false; $('#sendBtn').disabled = false; box.scrollTop = box.scrollHeight; input.focus();
}

// ---------- panel ----------
const money = n => new Intl.NumberFormat(undefined, { style: 'currency', currency: (S && S.settings.currency) || 'GBP' }).format(n || 0);
function when(iso) { const d = new Date(iso); if (isNaN(d)) return ''; const t = new Date(); const tm = new Date(t); tm.setDate(t.getDate() + 1);
  const day = d.toDateString() === t.toDateString() ? 'Today' : d.toDateString() === tm.toDateString() ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  return day + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }

function showTab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + name));
}
$('.tabs').onclick = e => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); };
document.querySelector('.bottom').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  document.querySelectorAll('.bottom button').forEach(x => x.classList.toggle('on', x === b));
  const v = b.dataset.view; $('#app').classList.toggle('show-panel', v !== 'chat'); if (v !== 'chat') showTab(v);
};

function renderPanel() {
  const open = S.tasks.filter(t => !t.done).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
  const done = S.tasks.filter(t => t.done);
  const nowIso = new Date().toISOString();
  $('#taskList').innerHTML = [...open, ...done].map(t => `<li class="${t.done ? 'done' : ''}"><button class="chk" data-task="${t.id}" data-done="${t.done ? 0 : 1}" aria-label="Toggle done"></button><div class="grow">${esc(t.title)}${t.due ? `<small class="${!t.done && t.due < nowIso ? 'late' : 'due'}">${when(t.due)}</small>` : ''}${t.notes ? `<small>${esc(t.notes)}</small>` : ''}${t.repeat ? `<small class="due">↻ ${({ daily: 'every day', weekdays: 'weekdays', weekly: 'every week', monthly: 'every month' })[t.repeat]}</small>` : ''}</div><button class="del" data-deltask="${t.id}" aria-label="Delete">×</button></li>`).join('') || '<li class="empty">Nothing coming up. Tell Aria what you need to do.</li>';

  const pend = S.approvals.filter(a => a.status === 'pending');
  $('#apCount').textContent = pend.length || '';
  $('#apList').innerHTML = S.approvals.map(a => `<li class="ap"><span class="kind">${esc(a.kind.toUpperCase())}</span><b>${esc(a.title)}</b>${a.to ? `<span class="meta">To: ${esc(a.to)}</span>` : ''}${a.subject ? `<span class="meta">Subject: ${esc(a.subject)}</span>` : ''}${a.amount != null ? `<span class="meta">Amount: ${money(a.amount)}</span>` : ''}
    ${a.status === 'pending' ? `<textarea data-body="${a.id}">${esc(a.body)}</textarea><div class="btns"><button class="no" data-ap="${a.id}" data-ok="0">Decline</button><button class="yes" data-ap="${a.id}" data-ok="1">Approve</button></div>` : `<div class="meta">${esc(a.body).slice(0, 220)}</div><span class="st ${a.status}">${a.status === 'approved' ? 'Approved' : 'Declined'}</span>`}</li>`).join('') || '<li class="empty">Nothing waiting. When Aria drafts an email, message or purchase, it shows up here for your OK.</li>';

  const G = S.goals || [];
  $('#goalBox').innerHTML = G.length ? `<h4>Goals</h4>${G.map(g => { const d = g.steps.filter(x => x.done).length; return `<div class="goal ${g.status}"><div class="gh"><b>${esc(g.title)}</b><span>${g.status === 'achieved' ? '🎉 Done' : g.status === 'dropped' ? 'Dropped' : `${d}/${g.steps.length}`}</span></div><div class="gbar"><i style="width:${Math.round(d / g.steps.length * 100)}%"></i></div>
    <ol>${g.steps.map((st, i) => `<li class="${st.done ? 'done' : ''}"><button class="chk" data-goal="${g.id}" data-step="${i + 1}" data-done="${st.done ? 0 : 1}" aria-label="Toggle step ${i + 1}"></button><span>${esc(st.text)}</span></li>`).join('')}</ol>${g.target ? `<small class="due">By ${esc(g.target)}</small>` : ''}</div>`; }).join('')}<h4>To-dos</h4>` : '<p class="hint">Tell Aria a goal, like "I want to run 5k by March", and she will turn it into a plan you can tick off.</p>';
  const m = S.money, cats = Object.entries(m.by_category).sort((a, b) => b[1] - a[1]), max = cats[0]?.[1] || 1;
  $('#moneyTotal').innerHTML = `${money(m.total)}<small>spent in the last 30 days</small>`;
  const B = m.budgets || {}, TM = m.this_month || {};
  $('#moneyBars').innerHTML = cats.map(([k, v]) => `<div class="bar"><div><span>${esc(k)}</span><span>${money(v)}</span></div><span class="t" style="width:${Math.max(3, v / max * 100)}%"></span></div>`).join('')
    + (Object.keys(B).length ? `<h4>Monthly budgets</h4>` + Object.entries(B).map(([k, b]) => { const sp = TM[k] || 0, pc = sp / b; return `<div class="bar bud ${pc > 1 ? 'over' : pc > .8 ? 'near' : ''}"><div><span>${esc(k)}</span><span>${money(sp)} of ${money(b)}</span></div><span class="t" style="width:${Math.min(100, Math.max(3, pc * 100))}%"></span><button class="del" data-delbud="${esc(k)}" aria-label="Remove ${esc(k)} budget">×</button></div>`; }).join('') : '');
  $('#expList').innerHTML = S.expenses.map(e => `<li><div class="grow">${money(e.amount)} · ${esc(e.category)}${e.note ? `<small>${esc(e.note)}</small>` : ''}<small>${esc(e.date)}</small></div><button class="del" data-delexp="${e.id}" aria-label="Delete">×</button></li>`).join('') || '<li class="empty">Tell Aria what you spend, like "£4 coffee", and it adds up here.</li>';

  const g = S.google || {};
  $('#gStatus').textContent = g.connected ? `Connected as ${g.email || 'your Gmail'}. Ask things like "any unread emails from Amazon?" or "email Sam that I'm running late".`
    : g.available ? 'Connect Gmail so Aria can check your inbox and send emails you approve.' : 'Gmail is not switched on for this server yet. The admin needs to add the Google keys.';
  $('#gBtns').innerHTML = g.connected ? '<button data-gdis="1" class="no">Disconnect</button>' : g.available ? '<button data-gcon="1">Connect Gmail</button>' : '';

  const dv = S.devices || [], on = dv.some(d => d.online);
  $('#dStatus').textContent = on ? 'Connected. Ask things like "open my Amazon orders" and Aria uses your Chrome, signed in as you.' : dv.length ? 'Helper added but not online. Open Chrome on that computer.' : 'Let Aria use your own Chrome, where you are already signed in to your sites.';
  $('#dList').innerHTML = dv.map(d => `<li><div class="grow">${esc(d.name)}<small class="${d.online ? 'due' : 'late'}">${d.online ? 'Online' : 'Offline'}</small></div>${d.online ? `<button class="chip" data-dtest="1">Test</button>` : ''}<button class="del" data-drm="${d.id}" aria-label="Remove">×</button></li>`).join('');

  $('#briefOn').checked = S.settings.briefing !== false;
  $('#voiceLang').value = S.settings.voiceLang || 'auto'; $('#voiceNote').textContent = S.voice ? 'Talk in any language, or mix them like Hinglish. Aria understands it and answers in the same language, out loud.' : 'Talking uses your browser, so pick the language you speak.';
  const CH = S.channels || {}, via = S.settings.remindVia || 'app';
  [...$('#remVia').options].forEach(o => { o.disabled = o.value !== 'app' && !CH[o.value]; o.textContent = o.textContent.replace(/ \(not set up\)$/, '') + (o.value !== 'app' && !CH[o.value] ? ' (not set up)' : ''); });
  $('#remVia').value = via; $('#briefOut').checked = !!S.settings.briefOut; $('#briefOut').disabled = via === 'app';
  const ph = S.phone; $('#phoneBox').innerHTML = (CH.sms || CH.whatsapp) ? (ph && ph.verified ? `<p class="hint">📱 ${esc(ph.number)} confirmed. <button class="chip no" id="phRm">Remove</button></p>`
    : ph && !ph.verified ? `<div class="row"><input id="phCode" inputmode="numeric" maxlength="6" placeholder="6-digit code" style="flex:1"><button id="phOk">Confirm</button></div><p class="hint">We sent a code to ${esc(ph.number)}. <button class="chip no" id="phRm">Change number</button></p>`
    : `<div class="row"><input id="phNum" type="tel" placeholder="+44 7700 900123" style="flex:1"><select id="phVia">${CH.sms ? '<option value="sms">SMS</option>' : ''}${CH.whatsapp ? '<option value="whatsapp">WhatsApp</option>' : ''}</select><button id="phSend">Send code</button></div>`) : '';
  $('#remNote').textContent = via === 'app' ? 'Reminders show up here in Aria. Pick e-mail, SMS or WhatsApp to get them even when Aria is closed.' : via === 'email' ? `Reminders also go to ${S.email || 'your e-mail'}.` : `Reminders also go to ${ph ? ph.number : 'your phone'} by ${via === 'sms' ? 'text message' : 'WhatsApp'}.`;
  const cb = $('#calBox'); if (cb) { const c = S.cal ? (S.cal.startsWith('http') ? S.cal : location.origin + S.cal) : '', wc = c.replace(/^https?:/, 'webcal:');
    cb.innerHTML = c ? `<p class="hint">📅 Your reminders are in your calendar feed, with an alert at the time. Free, and works with every phone.</p><div class="row"><a class="chip" href="https://calendar.google.com/calendar/r?cid=${encodeURIComponent(wc)}" target="_blank" rel="noopener">Google Calendar</a><a class="chip" href="${wc}">Apple / Outlook</a><button class="chip" id="calCopy">Copy link</button><button class="chip no" id="calOff">Turn off</button></div>`
      : `<div class="row"><button class="chip" id="calOn">📅 Add my reminders to my calendar</button></div><p class="hint">Free alerts on your phone, through Google, Apple or Outlook calendar.</p>`;
    const on = $('#calOn'), off = $('#calOff'), cp = $('#calCopy');
    on && (on.onclick = async () => { try { S = await api('/calendar', { body: {} }); renderPanel(); } catch (e) { toast(e.message); } });
    off && (off.onclick = async () => { try { S = await api('/calendar', { body: { off: true } }); renderPanel(); toast('Calendar feed turned off'); } catch (e) { toast(e.message); } });
    cp && (cp.onclick = () => { navigator.clipboard.writeText(c).then(() => toast('Link copied. In your calendar app choose "Add calendar from URL".')); }); }
  $('#remVia').onchange = async e => { try { S = await api('/settings', { body: { remindVia: e.target.value } }); toast('Saved'); renderPanel(); } catch (err) { toast(err.message); renderPanel(); } };
  $('#briefOut').onchange = async e => { try { S = await api('/settings', { body: { briefOut: e.target.checked } }); toast('Saved'); } catch (err) { toast(err.message); } };
  if ($('#phSend')) $('#phSend').onclick = async () => { try { S = await api('/phone', { body: { number: $('#phNum').value, via: $('#phVia').value } }); toast('Code sent'); renderPanel(); } catch (e) { toast(e.message); } };
  if ($('#phOk')) $('#phOk').onclick = async () => { try { S = await api('/phone/verify', { body: { code: $('#phCode').value } }); toast('Phone confirmed'); renderPanel(); } catch (e) { toast(e.message); } };
  if ($('#phRm')) $('#phRm').onclick = async () => { S = await api('/phone/remove', { body: {} }); renderPanel(); };
  $('#briefPlay').onclick = async () => { if (!('speechSynthesis' in window)) return toast('Your browser cannot read aloud.'); $('#briefPlay').disabled = true; $('#briefPlay').textContent = 'Getting your day…';
    try { const j = await api('/briefing', { body: {} }); speak(j.text.replace(/^- /gm, '').replace(/·/g, ',')); $('#briefStop').hidden = false; } catch (e) { toast(e.message); } $('#briefPlay').disabled = false; $('#briefPlay').textContent = "🔊 Hear today's briefing"; };
  $('#briefStop').onclick = () => { speechSynthesis.cancel(); $('#briefStop').hidden = true; };
  $('#accEmail').value = S.email || ''; $('#emailNote').textContent = S.email ? 'Password resets go to this e-mail.' : '⚠ Add your e-mail so you can reset your password if you forget it.';
  $('#accEmailSave').onclick = async () => { try { S = await api('/settings', { body: { email: $('#accEmail').value } }); toast('E-mail saved'); $('#emailNote').textContent = 'Password resets go to this e-mail.'; } catch (e) { toast(e.message); } };
  $('#voiceLang').onchange = async e => { try { S = await api('/settings', { body: { voiceLang: e.target.value } }); toast('Saved'); } catch (err) { toast(err.message); } };
  $('#briefOn').onchange = async e => { try { S = await api('/settings', { body: { briefing: e.target.checked } }); toast(e.target.checked ? 'Morning briefing on' : 'Morning briefing off'); } catch (err) { toast(err.message); } };

  $('#memList').innerHTML = S.memory.slice().reverse().map(x => `<li><div class="grow">${esc(x.text)}</div><button class="del" data-delmem="${x.id}" aria-label="Forget">×</button></li>`).join('') || '<li class="empty">Nothing yet. Aria saves facts you share, like your partner\'s name or your gym days.</li>';

  if (S.notifications.length) { toast('⏰ ' + S.notifications.map(n => n.text).join(' · ')); api('/notifications/read', { body: {} }).catch(() => {}); if (chatId) { const ib = S.chats.find(c => c.inbox); if (ib && ib.id === chatId) openChat(chatId); } renderSide(); }
}

document.getElementById('panel').addEventListener('click', async e => {
  const d = e.target.dataset;
  try {
    if (d.task) S = await api('/tasks/' + d.task, { body: { done: d.done === '1' } });
    else if (d.deltask) S = await api('/tasks/' + d.deltask, { method: 'DELETE' });
    else if (d.delexp) S = await api('/expenses/' + d.delexp, { method: 'DELETE' });
    else if (d.delmem) S = await api('/memory/' + d.delmem, { method: 'DELETE' });
    else if (d.logout) { localStorage.removeItem('aria_token'); location.reload(); return; }
    else if (d.delacct) {
      if (!confirm('Delete your Aria account and everything in it (chats, reminders, money, memory)? This cannot be undone.')) return;
      const pw = prompt('Type your password to confirm'); if (!pw) return;
      try { await api('/account/delete', { body: { password: pw } }); } catch (err) { toast(err.message); return; } localStorage.removeItem('aria_token'); location.reload(); return; }
    else if (d.dcode) { const r = await api('/devices/code', { body: {} }); $('#dCode').innerHTML = `Your code: <b style="font-size:20px;letter-spacing:3px">${r.code}</b> (valid 10 minutes)`; return; }
    else if (d.drm) { if (!confirm('Remove this Chrome helper?')) return; S = await api('/devices/remove', { body: { id: d.drm } }); }
    else if (d.dtest) { const r = await api('/devices/test', { body: {} }).catch(e => ({ error: e.message })); toast(r.error ? r.error : 'Your Chrome answered ✓'); return; }
    else if (d.gcon) { const r = await api('/google/start', { body: {} }); location.href = r.url; return; }
    else if (d.gdis) { if (!confirm('Disconnect Gmail?')) return; S = await api('/google/disconnect', { body: {} }); }
    else if (d.ap) { const body = document.querySelector(`[data-body="${d.ap}"]`)?.value; S = await api('/approvals/' + d.ap, { body: { approve: d.ok === '1', body } }); toast(d.ok === '1' ? 'Approved' : 'Declined'); }
    else return;
    renderPanel();
  } catch (err) { toast(err.message); }
});
document.addEventListener('click', async e => { const g = e.target.closest('[data-goal]'); if (g) { S = await api('/goals/' + g.dataset.goal, { body: { step: +g.dataset.step, done: g.dataset.done === '1' } }); renderPanel(); }
  const d = e.target.closest('[data-delbud]'); if (d) { S = await api('/budgets', { body: { category: d.dataset.delbud, amount: 0 } }); renderPanel(); } });
$('#budForm').onsubmit = async e => { e.preventDefault(); try { S = await api('/budgets', { body: { category: $('#budCat').value, amount: +$('#budAmt').value } }); $('#budCat').value = $('#budAmt').value = ''; renderPanel(); toast('Budget saved'); } catch (er) { toast(er.message); } };
// voice: talk to Aria in any language. With the server's speech service we record, send the audio, and Whisper works out the language
// by itself (Hindi, Hinglish, Spanish, Tamil… even mixed). Without it we fall back to the browser's own recognition.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition; let rec = null, speakNext = false, voiceLang = null;
const canRecord = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (window.AudioContext || window.webkitAudioContext));
function micSetup() { const btn = $('#micBtn'); if (!(S && S.voice && canRecord()) && !SR) return; btn.classList.remove('hidden'); }
function wav(chunks, rate) { const n = chunks.reduce((a, c) => a + c.length, 0), out = new DataView(new ArrayBuffer(44 + n * 2)); let o = 0; const w = s => { for (const ch of s) out.setUint8(o++, ch.charCodeAt(0)); };
  w('RIFF'); out.setUint32(o, 36 + n * 2, true); o += 4; w('WAVEfmt '); out.setUint32(o, 16, true); o += 4; out.setUint16(o, 1, true); o += 2; out.setUint16(o, 1, true); o += 2; out.setUint32(o, rate, true); o += 4; out.setUint32(o, rate * 2, true); o += 4; out.setUint16(o, 2, true); o += 2; out.setUint16(o, 16, true); o += 2; w('data'); out.setUint32(o, n * 2, true); o += 4;
  for (const c of chunks) for (let i = 0; i < c.length; i++) { const v = Math.max(-1, Math.min(1, c[i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; } return new Blob([out], { type: 'audio/wav' }); }
async function recordTurn() { // records until you stop talking (1.6 s of quiet) or tap again; max 60 s
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }), AC = window.AudioContext || window.webkitAudioContext, ac = new AC({ sampleRate: 16000 }), src = ac.createMediaStreamSource(stream), node = ac.createScriptProcessor(4096, 1, 1), chunks = [];
  let spoke = false, quiet = 0, done; const finished = new Promise(r => done = r), t0 = Date.now();
  node.onaudioprocess = e => { const d = e.inputBuffer.getChannelData(0); chunks.push(new Float32Array(d)); let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i]; const lvl = Math.sqrt(sum / (d.length / 4));
    $('#micBtn').style.setProperty('--lvl', Math.min(1, lvl * 12).toFixed(2)); if (lvl > 0.02) { spoke = true; quiet = 0; } else if (spoke) quiet += d.length / ac.sampleRate;
    if ((spoke && quiet > 1.6) || Date.now() - t0 > 60000 || (!spoke && Date.now() - t0 > 8000)) done(); };
  src.connect(node); node.connect(ac.destination); rec = { stop: () => done() }; await finished;
  node.disconnect(); src.disconnect(); stream.getTracks().forEach(t => t.stop()); const rate = ac.sampleRate; ac.close(); rec = null; return spoke ? wav(chunks, rate) : null; }
$('#micBtn').onclick = async () => { const btn = $('#micBtn'); if (rec) { rec.stop(); return; } if (busy) return; speechSynthesis && speechSynthesis.cancel();
  if (S && S.voice && canRecord()) { btn.classList.add('on'); const before = input.value; input.placeholder = 'Listening… speak in any language';
    try { const audio = await recordTurn(); btn.classList.remove('on'); input.placeholder = 'Message Aria…'; if (!audio) return toast('I did not hear anything. Tap the mic and talk.');
      btn.classList.add('wait'); input.placeholder = 'Understanding…'; const r = await fetch('/api/voice', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'audio/wav' }, body: audio }); const j = await r.json().catch(() => ({}));
      btn.classList.remove('wait'); input.placeholder = 'Message Aria…'; if (!r.ok) throw new Error(j.error || 'I could not understand that.'); if (!j.text) return toast('I did not catch that. Try again.');
      input.value = (before ? before + ' ' : '') + j.text; voiceLang = langOf(j.text); speakNext = true; sendMsg(); }
    catch (e) { btn.classList.remove('on', 'wait'); input.placeholder = 'Message Aria…'; rec = null; toast(/denied|NotAllowed|Permission/i.test(e.name + e.message) ? 'Allow the microphone to talk to Aria' : e.message); } return; }
  rec = new SR(); const pick = S && S.settings.voiceLang && S.settings.voiceLang !== 'auto' ? S.settings.voiceLang : navigator.language || 'en-GB'; rec.lang = pick; rec.interimResults = true; rec.continuous = false; btn.classList.add('on'); const before = input.value;
  rec.onresult = ev => { input.value = (before ? before + ' ' : '') + [...ev.results].map(r => r[0].transcript).join(''); };
  rec.onend = () => { btn.classList.remove('on'); rec = null; if (input.value.trim()) { voiceLang = pick; speakNext = true; sendMsg(); } };
  rec.onerror = ev => { if (ev.error === 'not-allowed') toast('Allow the microphone to talk to Aria'); };
  rec.start(); };
// which language a text is in, so it is read aloud by a voice that speaks it
const SCRIPTS = [[/[\u0900-\u097f]/, 'hi-IN'], [/[\u0980-\u09ff]/, 'bn-IN'], [/[\u0a00-\u0a7f]/, 'pa-IN'], [/[\u0a80-\u0aff]/, 'gu-IN'], [/[\u0b80-\u0bff]/, 'ta-IN'], [/[\u0c00-\u0c7f]/, 'te-IN'], [/[\u0c80-\u0cff]/, 'kn-IN'], [/[\u0d00-\u0d7f]/, 'ml-IN'], [/[\u0600-\u06ff]/, 'ar'], [/[\u0590-\u05ff]/, 'he-IL'],
  [/[\u3040-\u30ff]/, 'ja-JP'], [/[\uac00-\ud7af]/, 'ko-KR'], [/[\u4e00-\u9fff]/, 'zh-CN'], [/[\u0400-\u04ff]/, 'ru-RU'], [/[\u0370-\u03ff]/, 'el-GR'], [/[\u0e00-\u0e7f]/, 'th-TH']];
const WORDS = { 'es-ES': /\b(que|de|el|la|los|por|para|una|está|cómo|gracias|hola|mañana)\b/g, 'fr-FR': /\b(le|la|les|des|est|une|pour|avec|vous|je|bonjour|merci|demain)\b/g, 'de-DE': /\b(der|die|das|und|ist|nicht|ich|mit|für|bitte|danke|morgen)\b/g,
  'it-IT': /\b(il|che|della|per|sono|una|grazie|ciao|domani|non)\b/g, 'pt-BR': /\b(não|você|obrigad[oa]|olá|amanhã|uma|com|para|está)\b/g, 'nl-NL': /\b(het|een|niet|ik|je|bedankt|morgen|wat|voor)\b/g, 'id-ID': /\b(saya|anda|tidak|terima|kasih|besok|dan|yang|ini)\b/g,
  'tr-TR': /\b(ve|bir|bu|için|teşekkür|yarın|ben|sen)\b/g, 'hi-Latn': /\b(hai|hain|kya|kar|karo|nahi|nahin|mujhe|mera|meri|aur|kal|aaj|bhi|tum|aap|kaise|kuch)\b/g };
function langOf(text) { for (const [re, l] of SCRIPTS) if (re.test(text)) return l; const t = ' ' + text.toLowerCase() + ' '; let best = null, n = 1;
  for (const [l, re] of Object.entries(WORDS)) { const k = (t.match(re) || []).length; if (k > n) { n = k; best = l; } } return best === 'hi-Latn' ? 'en-IN' : best || null; }
function voiceFor(lang) { const vs = speechSynthesis.getVoices(), base = lang.split('-')[0]; return vs.find(v => v.lang === lang) || vs.find(v => v.lang.replace('_', '-').startsWith(base + '-')) || vs.find(v => v.lang.startsWith(base)) || null; }
function speak(text) { if (!('speechSynthesis' in window) || !text) return; speechSynthesis.cancel(); const clean = text.replace(/[*_`#>\[\]]/g, '').replace(/https?:\/\/\S+/g, ' ').slice(0, 3000);
  const fixed = S && S.settings.voiceLang && S.settings.voiceLang !== 'auto' ? S.settings.voiceLang : null, lang = langOf(clean) || fixed || voiceLang || navigator.language || 'en-GB';
  const u = new SpeechSynthesisUtterance(clean); u.lang = lang; const v = voiceFor(lang); if (v) u.voice = v; speechSynthesis.speak(u); }
if ('speechSynthesis' in window) { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices(); }
$('#taskForm').onsubmit = async e => { e.preventDefault(); const title = $('#taskTitle').value.trim(); if (!title) return; const v = $('#taskDue').value; S = await api('/tasks', { body: { title, due: v ? new Date(v).toISOString() : undefined, repeat: $('#taskRep').value || undefined } }); $('#taskTitle').value = ''; $('#taskDue').value = ''; renderPanel(); };
$('#memForm').onsubmit = async e => { e.preventDefault(); const text = $('#memText').value.trim(); if (!text) return; S = await api('/memory', { body: { text } }); $('#memText').value = ''; renderPanel(); };

setInterval(async () => { if (!token || busy || document.hidden) return; try { S = await api('/state'); renderPanel(); } catch (e) {} }, 30000);
if (resetT) logout(); else boot();
