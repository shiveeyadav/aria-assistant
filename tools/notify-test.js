// Reminders by e-mail, SMS and WhatsApp (fake Resend + fake Twilio), phone confirmation code, morning briefing on demand.
const { spawn } = require('child_process'), http = require('http'), fs = require('fs');
const PORT = 3962, B = 'http://127.0.0.1:' + PORT; let pass = 0, fail = 0; const ok = (c, m, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m + (c || x === undefined ? '' : ' — ' + JSON.stringify(x).slice(0, 200))); };
const mails = [], texts = [];
const fake = http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { r.setHeader('Content-Type', 'application/json');
  if (q.url.startsWith('/tw/')) { const auth = Buffer.from((q.headers.authorization || '').slice(6), 'base64').toString(); const f = new URLSearchParams(b);
    if (auth !== 'ACtest:tok') { r.statusCode = 401; return r.end('{"message":"Authenticate"}'); } if (!q.url.endsWith('/Accounts/ACtest/Messages.json')) { r.statusCode = 404; return r.end('{}'); }
    texts.push({ to: f.get('To'), from: f.get('From'), body: f.get('Body') }); return r.end('{"sid":"SM1"}'); }
  mails.push(JSON.parse(b)); r.end('{"id":"1"}'); }); }).listen(4993);
fs.rmSync('/tmp/arian', { recursive: true, force: true });
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT, DATA_DIR: '/tmp/arian', PUBLIC_URL: B, RESEND_API_KEY: 'x', RESEND_API: 'http://127.0.0.1:4993/',
  TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'tok', TWILIO_SMS_FROM: '+15005550006', TWILIO_WHATSAPP_FROM: '+14155238886', TWILIO_API: 'http://127.0.0.1:4993/tw/' }, stdio: 'ignore' });
const j = async (p, b, t) => { const r = await fetch(B + '/api' + p, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => ({})) }; };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => { await wait(900);
  const T = (await j('/register', { name: 'remi', password: 'secret1', email: 'remi@x.com' })).d.token;
  let r = await j('/state', null, T); ok(r.d.channels.email && r.d.channels.sms && r.d.channels.whatsapp && !r.d.phone, 'channels on, no phone yet');
  r = await j('/settings', { remindVia: 'sms' }, T); ok(r.s === 400 && /phone/.test(r.d.error), 'SMS needs a confirmed phone');
  r = await j('/settings', { remindVia: 'pigeon' }, T); ok(r.s === 400, 'unknown channel refused');
  r = await j('/settings', { remindVia: 'email' }, T); ok(r.d.settings.remindVia === 'email', 'reminders by e-mail');
  r = await j('/tasks', { title: 'Call mum', due: new Date(Date.now() - 1000).toISOString() }, T); await wait(21500);
  const m = mails.find(x => /Call mum/.test(x.subject || '')); ok(m && (m.to === 'remi@x.com' || (m.to || []).includes('remi@x.com')) && /Reminder: Call mum/.test(m.html), 'due reminder e-mailed', mails.map(x => x.subject));
  r = await j('/state', null, T); ok(r.d.notifications.some(n => n.text === 'Call mum'), 'still shows in the app too');
  r = await j('/phone', { number: '07700', via: 'sms' }, T); ok(r.s === 400, 'number needs the country code');
  r = await j('/phone', { number: '+44 7700 900123', via: 'sms' }, T); const sent = texts[0]; ok(r.s === 200 && sent && sent.to === '+447700900123' && /Your Aria code is \d{6}/.test(sent.body) && !r.d.phone.verified, 'code sent by SMS');
  const code = sent.body.match(/\d{6}/)[0];
  r = await j('/phone/verify', { code: '000000' === code ? '111111' : '000000' }, T); ok(r.s === 400, 'wrong code refused');
  r = await j('/phone/verify', { code }, T); ok(r.s === 200 && r.d.phone.verified && r.d.settings.remindVia === 'sms', 'phone confirmed, reminders by SMS');
  r = await j('/tasks', { title: 'Dentist', due: new Date(Date.now() - 1000).toISOString() }, T); await wait(21500);
  ok(texts.some(t => t.to === '+447700900123' && /Reminder: Dentist/.test(t.body) && !/\*\*/.test(t.body)), 'due reminder sent by SMS (no markdown)', texts.map(t => t.body));
  r = await j('/phone/remove', {}, T); r = await j('/phone', { number: '+447700900124', via: 'whatsapp' }, T); const w = texts[texts.length - 1];
  ok(w.to === 'whatsapp:+447700900124' && w.from === 'whatsapp:+14155238886', 'WhatsApp code goes through WhatsApp');
  r = await j('/phone/verify', { code: w.body.match(/\d{6}/)[0] }, T); ok(r.d.settings.remindVia === 'whatsapp', 'reminders by WhatsApp');
  r = await j('/settings', { briefOut: true }, T); ok(r.d.settings.briefOut === true, 'briefing also sent out');
  r = await j('/briefing', {}, T); ok(r.s === 200 && /Good morning/.test(r.d.text), 'briefing on demand for the voice button');
  r = await j('/phone/remove', {}, T); ok(!r.d.phone && r.d.settings.remindVia === 'app', 'removing the phone goes back to in-app');
  console.log(`\n${pass} passed, ${fail} failed`); srv.kill(); fake.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
