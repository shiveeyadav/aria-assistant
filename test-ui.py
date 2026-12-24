import asyncio
from playwright.async_api import async_playwright
async def run(tag, vp, mob):
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path='/usr/bin/google-chrome'); ctx=await b.new_context(viewport=vp,is_mobile=mob,has_touch=mob); pg=await ctx.new_page()
        errs=[]; pg.on('pageerror',lambda e:errs.append('PAGE '+str(e))); pg.on('console',lambda m: errs.append(m.text) if m.type=='error' else None)
        dlg=[]; 
        async def on_dialog(d):
            dlg.append(d.message[:40]); await d.accept('secret12' if d.type=='prompt' else None)
        pg.on('dialog', lambda d: asyncio.ensure_future(on_dialog(d)))
        await pg.goto('http://localhost:3916/'); await pg.screenshot(path=f'/tmp/a_{tag}_0.png')
        await pg.click('#aSwitch'); await pg.fill('#aName','ui'+tag); await pg.fill('#aPass','secret12'); await pg.fill('#aEmail', 'ui'+tag+'@example.com'); await pg.click('#aBtn'); await pg.wait_for_timeout(1500)
        await pg.screenshot(path=f'/tmp/a_{tag}_1home.png')
        for t in ['hello','remember my sister is Priya','remind me to call the bank tomorrow','I spent 12.50 on lunch','email Sam I am late','open the test shop']:
            await pg.fill('#input',t); await pg.click('#sendBtn'); await pg.wait_for_selector('#typing', state='detached', timeout=40000); await pg.wait_for_timeout(300)
        await pg.screenshot(path=f'/tmp/a_{tag}_2chat.png', full_page=False)
        acts=await pg.locator('.act').count(); shots=await pg.locator('.shot img').count()
        async def tab(name):
            if mob: await pg.click(f'.bottom [data-view={name}]')
            else: await pg.click(f'.tabs [data-tab={name}]')
            await pg.wait_for_timeout(400)
        await tab('approvals'); await pg.screenshot(path=f'/tmp/a_{tag}_3ap.png')
        await pg.click('[data-ap][data-ok="1"]'); await pg.wait_for_timeout(600); apstate=await pg.inner_text('#apList')
        await tab('upcoming'); await pg.screenshot(path=f'/tmp/a_{tag}_4up.png')
        await tab('money'); await pg.screenshot(path=f'/tmp/a_{tag}_5money.png')
        await tab('memory'); await pg.screenshot(path=f'/tmp/a_{tag}_6mem.png')
        await tab('settings'); await pg.click('[data-dcode]'); await pg.wait_for_timeout(500); await pg.screenshot(path=f'/tmp/a_{tag}_7set.png')
        code=await pg.inner_text('#dCode')
        await pg.click('[data-delacct]'); await pg.wait_for_timeout(1500)
        gone=await pg.is_visible('#authForm')
        print(tag, {'actions':acts,'screenshots':shots,'approved':'Approved' in apstate,'code':code[:30],'deleted_back_to_login':gone,'dialogs':dlg,'errors':errs[:5]})
        await b.close()
async def main():
    await run('desk',{'width':1280,'height':800},False); await run('phone',{'width':390,'height':844},True)
asyncio.run(main())
