import asyncio, json, urllib.request
from playwright.async_api import async_playwright
def api(path, body=None, tok=None):
    req=urllib.request.Request('http://localhost:3914/api/'+path, data=json.dumps(body).encode() if body is not None else None, headers={'Content-Type':'application/json', **({'Authorization':'Bearer '+tok} if tok else {})}, method='POST' if body is not None else 'GET')
    try:
        with urllib.request.urlopen(req, timeout=90) as r: return json.loads(r.read())
    except urllib.error.HTTPError as e: return {'http':e.code,'body':e.read().decode()[:200]}
async def main():
    tok=api('register',{'name':'exttester','password':'secret12'})['token']
    code=api('devices/code',{},tok)['code']; print('code',code)
    async with async_playwright() as p:
        ctx=await p.chromium.launch_persistent_context('/tmp/extprof', executable_path='/usr/bin/google-chrome', headless=True,
            args=['--headless=new','--disable-extensions-except=/home/claude/aria/extension','--load-extension=/home/claude/aria/extension'])
        for _ in range(20):
            if ctx.service_workers: break
            await asyncio.sleep(0.5)
        sw=ctx.service_workers[0]; ext_id=sw.url.split('/')[2]; print('ext',ext_id)
        pg=await ctx.new_page(); await pg.goto(f'chrome-extension://{ext_id}/popup.html')
        await pg.fill('#code',code); await pg.fill('#server','http://localhost:3914'); await pg.click('#pair button')
        await pg.wait_for_timeout(1500); print('popup:', (await pg.inner_text('body'))[:120].replace('\n',' | '))
        await asyncio.sleep(2)
        st=api('state',None,tok); print('devices', st['devices'])
        print('ping', api('devices/test',{},tok))
        c=api('chats',{},tok)
        loop=asyncio.get_running_loop()
        r=await loop.run_in_executor(None, lambda: api('chats/'+c['id']+'/send',{'text':'search my shop'},tok))
        for e in r.get('events',[]): print('EV', e.get('tool'), 'shot' if e.get('shot') else '', (e.get('text') or json.dumps(e.get('result'))[:150]))
        # password field must be refused
        await ctx.close()
asyncio.run(main())
