const $ = s => document.querySelector(s);
async function render() {
  const c = await chrome.storage.local.get(['server', 'token', 'user', 'status']);
  $('#paired').hidden = !c.token; $('#pair').hidden = !!c.token;
  if (c.token) { $('#who').textContent = 'Connected to ' + (c.user || 'Aria'); $('#status').textContent = c.status || ''; }
  else if (c.server) $('#server').value = c.server;
}
$('#pair').onsubmit = async e => {
  e.preventDefault(); $('#err').textContent = '';
  const server = $('#server').value.trim().replace(/\/$/, '');
  try {
    const r = await fetch(server + '/api/agent/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: $('#code').value, name: 'Chrome on ' + (navigator.userAgentData && navigator.userAgentData.platform || navigator.platform) }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Could not connect');
    await chrome.storage.local.set({ server, token: j.token, user: j.user, status: 'Connected' });
    chrome.runtime.sendMessage('start'); render();
  } catch (err) { $('#err').textContent = err.message; }
};
$('#unpair').onclick = async () => { await chrome.storage.local.remove(['token', 'user', 'status']); render(); };
$('#show').onclick = async () => {
  const { tabId } = await chrome.storage.session.get('tabId');
  if (!tabId) return;
  try { const t = await chrome.tabs.get(tabId); await chrome.windows.update(t.windowId, { focused: true }); } catch (e) {}
};
render();
