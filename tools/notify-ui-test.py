# Reminders settings in the browser with a fake Twilio. Starts its own servers.
import subprocess, time, json, os, shutil, http.server, threading, urllib.parse
from playwright.sync_api import sync_playwright
TXT=[]
class H(http.server.BaseHTTPRequestHandler):
  def do_POST(s):
    n=int(s.headers['Content-Length']); b=s.rfile.read(n).decode(); TXT.append(dict(urllib.parse.parse_qsl(b))) if '/tw/' in s.path else None
    s.send_response(200); s.send_header('Content-Type','application/json'); s.end_headers(); s.wfile.write(b'{"sid":"SM1","id":"1"}')
  def log_message(s,*a): pass
threading.Thread(target=http.server.HTTPServer(('127.0.0.1',4994),H).serve_forever,daemon=True).start()
shutil.rmtree('/tmp/arianu',ignore_errors=True)
srv=subprocess.Popen(['node','server.js'],env={**os.environ,'PORT':'3963','DATA_DIR':'/tmp/arianu','RESEND_API_KEY':'x','RESEND_API':'http://127.0.0.1:4994/','TWILIO_ACCOUNT_SID':'ACt','TWILIO_AUTH_TOKEN':'t','TWILIO_SMS_FROM':'+15005550006','TWILIO_API':'http://127.0.0.1:4994/tw/'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
ok=lambda c,m: print(('PASS ' if c else 'FAIL ')+m)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome'); pg=b.new_page(viewport={'width':1300,'height':900}); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.route('**/*', lambda r: r.abort() if 'shipvolta' in r.request.url or 'fonts.g' in r.request.url else r.continue_())
    pg.goto('http://localhost:3963/'); pg.click('#aSwitch'); pg.fill('#aName','remui'); pg.fill('#aPass','secret12'); pg.fill('#aEmail','remui@example.com'); pg.click('#aBtn'); pg.wait_for_timeout(1500)
    pg.click('.tabs [data-tab=settings]') if pg.locator('.tabs [data-tab=settings]').count() else None; pg.wait_for_timeout(400)
    ok(pg.locator('#remVia option[value=whatsapp]').get_attribute('disabled') is not None,'WhatsApp marked not set up')
    pg.select_option('#remVia','email'); pg.wait_for_timeout(500); ok('remui@example.com' in pg.inner_text('#remNote'),'reminders by e-mail')
    pg.fill('#phNum','+447700900123'); pg.click('#phSend'); pg.wait_for_selector('#phCode'); code=[t for t in TXT if 'Body' in t][-1]['Body'][-6:]
    pg.fill('#phCode',code); pg.click('#phOk'); pg.wait_for_timeout(600); ok('confirmed' in pg.inner_text('#phoneBox'),'phone confirmed in the UI'); ok(pg.input_value('#remVia')=='sms','switched to SMS')
    pg.check('#briefOut'); pg.wait_for_timeout(400)
    pg.evaluate("() => { window._said = ''; window.speechSynthesis.speak = (u) => { window._said = u ? u.text : 'NULL'; }; }"); pg.click('#briefPlay'); pg.wait_for_timeout(1200); said=pg.evaluate("window._said"); ok('Good morning' in said and '**' not in said,'briefing read aloud')
    pg.screenshot(path='/tmp/aria_set.png'); print('errs',errs)
finally: srv.kill()
