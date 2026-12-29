# Voice in any language: fake microphone (a tone, then quiet) -> recorded WAV -> fake Whisper says Hindi -> Aria answers -> read aloud in Hindi.
# Starts its own servers. Needs /tmp/speech.wav (2 s tone + 4 s silence, 16 kHz mono).
import subprocess, time, json, os, shutil, http.server, threading
from playwright.sync_api import sync_playwright
GOT=[]
class H(http.server.BaseHTTPRequestHandler):
  def do_POST(s):
    n=int(s.headers['Content-Length']); b=s.rfile.read(n); GOT.append({'auth':s.headers.get('Authorization'),'wav':b'RIFF' in b[:2000] and b'WAVE' in b[:2000],'model':b'whisper-large-v3-turbo' in b,'lang':b'name="language"' in b,'size':n})
    s.send_response(200); s.send_header('Content-Type','application/json'); s.end_headers(); s.wfile.write(json.dumps({'text':'मुझे याद दिलाना कि कल माँ को फ़ोन करना है'}).encode())
  def log_message(s,*a): pass
threading.Thread(target=http.server.HTTPServer(('127.0.0.1',4996),H).serve_forever,daemon=True).start()
class AI(http.server.BaseHTTPRequestHandler):
  def do_POST(s):
    n=int(s.headers['Content-Length']); j=json.loads(s.rfile.read(n)); sysmsg=j['messages'][0]['content']
    s.send_response(200); s.send_header('Content-Type','application/json'); s.end_headers(); s.wfile.write(json.dumps({'choices':[{'message':{'role':'assistant','content':'ठीक है, मैं कल आपको याद दिला दूँगी।' if 'same language and script' in sysmsg else 'OK'}}]}).encode())
  def log_message(s,*a): pass
threading.Thread(target=http.server.HTTPServer(('127.0.0.1',4997),AI).serve_forever,daemon=True).start()
shutil.rmtree('/tmp/ariavo',ignore_errors=True)
srv=subprocess.Popen(['node','server.js'],env={**os.environ,'PORT':'3964','DATA_DIR':'/tmp/ariavo','TELNYX_API_KEY':'KEYtest','STT_URL':'http://127.0.0.1:4996/stt','MINIMAX_API_KEY':'x','MINIMAX_BASE_URL':'http://127.0.0.1:4997','MM_BASE':'http://127.0.0.1:4997'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1.2)
P=[0,0]
def ok(c,m): P[0 if c else 1]+=1; print(('PASS ' if c else 'FAIL ')+m)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture=/tmp/speech.wav'])
    ctx=b.new_context(viewport={'width':1300,'height':900},permissions=['microphone']); pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.route('**/*', lambda r: r.abort() if 'shipvolta' in r.request.url or 'fonts.g' in r.request.url else r.continue_())
    pg.add_init_script("window._said=[]; const _s=speechSynthesis.speak.bind(speechSynthesis); speechSynthesis.speak=u=>{window._said.push({text:u.text,lang:u.lang})};")
    pg.goto('http://localhost:3964/'); pg.click('#aSwitch'); pg.fill('#aName','voiceui'); pg.fill('#aPass','secret12'); pg.fill('#aEmail','voiceui@example.com'); pg.click('#aBtn'); pg.wait_for_timeout(1500)
    ok(pg.locator('#micBtn:not(.hidden)').count()==1,'mic button shown')
    pg.click('#micBtn')
    for _ in range(50):
      pg.wait_for_timeout(500)
      if pg.evaluate('(window._said||[]).length'): break
    ok(GOT and GOT[0]['wav'] and GOT[0]['model'] and GOT[0]['auth']=='Bearer KEYtest' and not GOT[0]['lang'],'recorded WAV sent to Whisper, language left to auto-detect '+json.dumps(GOT[:1]))
    body=pg.inner_text('body'); ok('मुझे याद दिलाना' in body,'Hindi speech appears as my message')
    ok('याद दिला दूँगी' in body,'Aria answers in Hindi')
    said=pg.evaluate('window._said'); ok(said and said[-1]['lang']=='hi-IN','reply read aloud in a Hindi voice '+json.dumps(said[-1:],ensure_ascii=False))
    # settings: pick a language
    pg.click('.tabs [data-tab=settings]') if pg.locator('.tabs [data-tab=settings]').count() else None; pg.wait_for_timeout(300)
    ok('any language' in pg.inner_text('#voiceNote'),'settings explain voice works in any language')
    pg.select_option('#voiceLang','es-ES'); pg.wait_for_timeout(500); st=json.load(open('/tmp/ariavo/db.json')) if os.path.exists('/tmp/ariavo/db.json') else {}
    pg.wait_for_timeout(800); st=json.load(open('/tmp/ariavo/db.json')); ok(st['users']['voiceui']['settings'].get('voiceLang')=='es-ES','voice language saved')
    pg.evaluate("window._said=[]"); pg.evaluate("speak('Hola, mañana a las siete tienes que llamar a tu madre, gracias')"); s2=pg.evaluate('window._said'); ok(s2 and s2[-1]['lang']=='es-ES','Spanish text read in a Spanish voice')
    pg.evaluate("window._said=[]"); pg.evaluate("speak('Haan theek hai, kal subah main tumhe yaad dila dungi, aur kuch?')"); s3=pg.evaluate('window._said'); ok(s3 and s3[-1]['lang']=='en-IN','Hinglish read with an Indian English voice')
    ok(not errs,'no page errors '+str(errs[:2]))
finally: srv.kill()
print(f'\n{P[0]} passed, {P[1]} failed')
