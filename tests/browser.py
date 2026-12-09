"""Run with python tests/browser.py --browser chromium|firefox (Python Playwright).
All identity, database and compute traffic in this suite is local test data.
"""
import argparse
import asyncio
import base64
import functools
import json
import os
import shutil
import statistics
import threading
import time
import uuid
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
A = "00000000-0000-4000-8000-000000000001"
B = "00000000-0000-4000-8000-000000000002"
ARTIFACT = "a" * 32
OUTPUT = "Привет, е\u0301 и 👩🏽‍💻!\n\n## Результат\n\n| Язык | Ответ |\n|---|---|\n| Python | Да |\n\n```python\nprint('Привет')\n```\n\n> Вывод [1]\n\n- [x] Проверено\n\n$$x^2 + y^2$$\n\n<details>\n<summary>Подробнее</summary>\nПодробный **ответ**.\n</details>"
EVENTS = [
    {"type":"start"}, {"type":"progress","stage":"queued"},
    {"type":"delta","reason":"Сопоставляю данные 👩🏽‍💻."},
    {"type":"progress","stage":"search","round":1,"query":"пример исследования"},
    {"type":"tool_result","result":"Получена таблица","sources":[{"title":"Пример","url":"https://example.test/article","snippet":"Тестовый источник."}]},
    {"type":"progress","stage":"search","round":2,"query":"вторая выборка"},
    {"type":"delta","reason":" Проверяю вывод."},
    {"type":"delta","content":"Черновой текст"}, {"type":"snapshot","content":OUTPUT[:18]},
    {"type":"delta","content":OUTPUT[18:]},
    {"type":"done","content":OUTPUT,"tokens":90,"tps":25.5,"total_s":3.5,
     "artifacts":[{"id":ARTIFACT,"name":"report.csv","size":8},{"id":"b"*32,"name":"view.html","size":41}]}
]

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass
    def translate_path(self, path):
        relative = urlparse(path).path.removeprefix('/Axion_AI/').lstrip('/')
        if not relative: relative = 'index.html'
        target = (ROOT / relative).resolve()
        if ROOT not in target.parents or relative.startswith(('.', 'node_modules')): return '/dev/null'
        return str(target)

def fixture_user(uid):
    return {"id":uid,"email":"axion-test@example.invalid","aud":"authenticated","role":"authenticated",
            "app_metadata":{"provider":"google"},"user_metadata":{"full_name":"Тестовый профиль"},"created_at":"2026-01-01T00:00:00Z"}

def fixture_session(uid):
    user = fixture_user(uid)
    expires = int(time.time()) + 3600
    def enc(data): return base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip('=')
    token = '.'.join([enc({"alg":"HS256","typ":"JWT"}),enc({"sub":uid,"exp":expires,"role":"authenticated","aud":"authenticated"}),enc("fixture")])
    return {"access_token":token,"refresh_token":"fixture-refresh","token_type":"bearer","expires_in":3600,"expires_at":expires,"user":user}

class BackendFixture:
    def __init__(self):
        self.rows = {A:{},B:{}}
        self.lookup = "online"
        self.instance = "fixture-instance"
        self.received = []
        self.authorize = None
        self.conflict = False
        self.problems = []
        self.oauth_user = A
        self.generations = 0

    async def route(self, route):
        req = route.request
        u = urlparse(req.url)
        path, q = u.path, parse_qs(u.query)
        headers = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"*","Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,OPTIONS"}
        async def reply(data, status=200, typ='application/json'):
            await route.fulfill(status=status, headers=headers, content_type=typ, body=json.dumps(data,ensure_ascii=False) if typ=='application/json' else data)
        if req.method=='OPTIONS': return await reply('',204,'text/plain')
        if path.endswith('/config.js'):
            return await reply("window.AXION_CONFIG={supabaseUrl:'https://fixture.supabase.test',publishableKey:'sb_publishable_test',allowedTunnelHosts:['compute.axion.test','second.axion.test'],allowedTunnelSuffixes:[]};",typ='text/javascript')
        if u.hostname in ('127.0.0.1','localhost'): return await route.continue_()
        if path=='/auth/v1/authorize':
            self.authorize=q
            return await route.fulfill(status=302,headers={**headers,'Location':q['redirect_to'][0]+'?code=local-provider-code'},body='')
        if path=='/auth/v1/token':
            if not req.post_data_json.get('code_verifier'): self.problems.append('missing PKCE verifier')
            return await reply(fixture_session(self.oauth_user))
        if path=='/auth/v1/user': return await reply(fixture_user(self.oauth_user))
        if path=='/auth/v1/logout': return await reply({})
        if path.endswith('/axion_pages_server'):
            if self.lookup=='network': return await route.abort()
            if self.lookup=='offline': return await reply(None)
            endpoint={'moved':'https://second.axion.test','untrusted':'https://outside.test'}.get(self.lookup,'https://compute.axion.test')
            heartbeat='2020-01-01T00:00:00Z' if self.lookup=='stale' else datetime.now(timezone.utc).isoformat()
            return await reply({"endpoint":endpoint,"instance":self.instance,"vision":True,"max_tokens":4096,"heartbeat":heartbeat})
        if path.endswith('/axion_pages_chats'):
            auth=req.headers.get('authorization','').split('.')
            if len(auth)!=3: self.problems.append('missing cloud identity'); return await reply({},401)
            uid=json.loads(base64.urlsafe_b64decode(auth[1]+'==='))['sub']
            rows=self.rows[uid]
            if req.method=='POST':
                values=req.post_data_json
                if not isinstance(values,list):values=[values]
                if any(v['owner']!=uid or v['id'] in rows for v in values):return await reply({},409)
                for v in values:rows[v['id']]=v
                return await reply([{"id":v['id'],"revision":v['revision']} for v in values],201)
            if q.get('owner')!=['eq.'+uid]:self.problems.append('missing account filter');return await reply({},403)
            if req.method=='GET':
                result=sorted(rows.values(),key=lambda c:c['id'])
                key=q.get('id',[''])[0]
                if key.startswith('gt.'):result=[r for r in result if r['id']>key[3:]]
                if key.startswith('in.'):result=[r for r in result if r['id'] in key[3:].strip('()').split(',')]
                fields=q['select'][0].split(',')
                return await reply([{k:r[k] for k in fields} for r in result[:int(q.get('limit',['60'])[0])]])
            key=q['id'][0][3:]
            if self.conflict or key not in rows or q.get('revision')!=['eq.'+str(rows[key]['revision'])]:return await reply([])
            if req.method=='PATCH':rows[key]=req.post_data_json;return await reply([{"revision":rows[key]['revision']}])
            if req.method=='DELETE':rows.pop(key);return await reply([{"id":key}])
        if u.hostname in ('compute.axion.test','second.axion.test'):
            if not req.headers.get('authorization','').startswith('Bearer '):self.problems.append('missing bearer')
            if req.method=='POST' and req.headers.get('x-axion-session')!='fixture-scope':self.problems.append('missing account scope')
            if path=='/api/account':return await reply({"scope":"fixture-scope"})
            if path=='/api/files/upload':
                self.received.append(req.post_data_json)
                return await reply({"id":"fixture-file","name":req.post_data_json['name']})
            if path=='/api/chat':
                self.generations+=1;self.received.append(req.post_data_json)
                return await reply('\n'.join(json.dumps(e,ensure_ascii=False) for e in EVENTS),typ='application/x-ndjson')
            if path=='/api/artifacts/'+'b'*32:return await reply('<h1>Документ</h1><p>Тест</p>',typ='text/html')
            if path=='/api/artifacts/'+ARTIFACT:return await reply('a,b\n1,2\n',typ='text/csv')
        if u.hostname=='example.test':return await reply('',204,'image/png')
        self.problems.append('unexpected route '+path)
        return await reply({},404)

async def suite(p, browser_name, base, out):
    options = {'headless':True}
    if browser_name=='chromium':
        binary=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium')
        if binary: options['executable_path']=binary
        options['args']=['--no-sandbox','--disable-dev-shm-usage']
    browser=await getattr(p,browser_name).launch(**options)
    ctx=await browser.new_context(viewport={'width':1366,'height':768},accept_downloads=True)
    backend=BackendFixture()
    await ctx.route('**/*',backend.route)
    page=await ctx.new_page()
    page.set_default_timeout(7000)
    errors=[];console=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.on('console',lambda m: console.append(m.text) if m.type=='error' else None)
    tests=[]
    l=page.locator
    async def click(selector): await l(selector).click()
    async def prefs(key): await click('#model');await click('[data-section='+key+']')
    async def close(dialog='#prefs'):await click(dialog+' [data-close]');await expect(l(dialog)).not_to_be_visible()
    async def check_server():
        await prefs('advanced');await click('#reconnect');await close()
    async def record(name): tests.append(name);print(browser_name,name,flush=True)
    try:
        await page.goto(base)
        await expect(l('#serverText')).to_have_text('Сервер онлайн')
        await expect(l('#composeUnit')).to_be_visible()
        await expect(l('#send')).to_be_disabled()
        await l('[data-prompt]').first.click();await expect(l('#prompt')).to_have_value(__import__('re').compile('Transformer'))
        await expect(l('#send')).to_be_enabled()
        await l('#send').click()
        await expect(l('#signupDialog')).to_be_visible()
        await expect(l('#prompt')).to_have_value(__import__('re').compile('Transformer'))
        await close('#signupDialog')
        await record('guest composer and registration gate')
        await l('#interfaceMode').click()
        await expect(l('html')).to_have_attribute('data-interface','advanced')
        layouts={}
        for w,h in [(360,800),(390,844),(768,1024),(1024,768),(1366,768),(1920,1080)]:
            await page.set_viewport_size({'width':w,'height':h})
            await page.wait_for_timeout(240)
            bounds=await page.evaluate("""() => {
              const rect=s=>document.querySelector(s).getBoundingClientRect();
              const a=rect('#composer'), b=rect('.hero'), c=rect('.starters');
              return {overflow:document.documentElement.scrollWidth>innerWidth,overlap:b.bottom>a.top+1||a.bottom>c.top+1,
                width:Math.round(a.width),height:Math.round(a.height)};
            }""")
            assert not bounds['overflow'] and not bounds['overlap'],(w,bounds)
            layouts[str(w)]=bounds
            if w<851:
                await click('#openSide');await expect(l('#main')).to_have_attribute('inert','')
                await page.keyboard.press('Escape');await expect(l('#main')).not_to_have_attribute('inert','')
        await record('six viewport sizes, mobile drawer and keyboard navigation')
        await page.set_viewport_size({'width':1366,'height':768})
        await prefs('appearance')
        for theme in ['light','amoled','system','dark']:
            await l('#theme').select_option(theme)
            await expect(l('html')).to_have_attribute('data-theme',theme)
        await l('#stream').select_option('natural');await l('#density').select_option('compact');await close()
        await page.reload();await expect(l('#stream')).to_have_value('natural')
        await prefs('account')
        await close('#prefs')
        await l('#prompt').fill('Черновик до входа')
        await l('#prompt').press('Enter')
        await expect(l('#signupDialog')).to_be_visible()
        await click('#signupContinue')
        await expect(l('#accountName')).to_have_text('Тестовый профиль')
        assert backend.authorize['provider']==['google'] and backend.authorize['code_challenge_method'][0].lower()=='s256'
        assert 'code=' not in page.url
        await expect(l('#prompt')).to_have_value('Черновик до входа')
        await record('appearance persistence and Google OAuth PKCE redirect/callback via local provider fixture')
        await l('#file').set_input_files({'name':'notes.txt','mimeType':'text/plain','buffer':b'hello'})
        await expect(l('#attachments')).to_contain_text('notes.txt')
        await l('#file').set_input_files({'name':'image.png','mimeType':'image/png','buffer':base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGOsiLrEwMDAxMDAwMDAAAATgAGo6YsaDQAAAABJRU5ErkJggg==')})
        await expect(l('#attachments img')).to_have_count(1)
        await click('[aria-label="Убрать image.png"]')
        await l('#prompt').fill('Составь таблицу')
        await l('#prompt').press('Shift+Enter');await l('#prompt').press('End');await l('#prompt').press('Enter')
        await expect(l('.code-block')).to_be_visible()
        await expect(l('.katex')).to_have_count(1)
        await expect(l('table td').first).to_have_text('Python')
        await expect(l('.code-block .token')).not_to_have_count(0)
        await expect(l('input[type=checkbox]:disabled')).to_have_count(1)
        await expect(l('.body details summary')).to_have_text('Подробнее')
        saved=next(iter(backend.rows[A].values()))
        assert saved['messages'][-1]['content']==OUTPUT and saved['revision']==2
        assert saved['messages'][-1]['reason']=='Сопоставляю данные 👩🏽‍💻. Проверяю вывод.'
        payload=next(req for req in backend.received if 'chat_id' in req)
        assert payload['max_new_tokens']==4096 and payload['messages'][0]['attachment_ids']==['fixture-file']
        assert set(payload)=={'messages','chat_id','reasoning_effort','web_mode','max_new_tokens','intelligence_profile','self_verify','sampling_mode','loop_passes','archive'}
        await click('.panel-summary:has-text("Завершено")');await expect(l('.events')).to_contain_text('Раунд 2')
        await click('.sources .panel-summary');await expect(l('.sources a')).to_have_attribute('href','https://example.test/article')
        assert await l('.body a').first.get_attribute('href')=='https://example.test/article'
        await record('uploads, image previews, NDJSON, snapshots, thinking, two research rounds, tools, citations, Markdown, code, math and schema')
        async with page.expect_download() as downloaded: await click('.code-head [aria-label="Скачать код"]')
        assert (await downloaded.value).suggested_filename=='axion.py'
        await click('.code-toggle');await expect(l('.code-block pre')).to_be_hidden()
        await click('.code-toggle')
        async with page.expect_download() as downloaded: await click('.file-card:first-of-type [aria-label="Скачать файл"]' if await l('.file-card:first-of-type').count() else '.file-card >> nth=0 >> [aria-label="Скачать файл"]')
        assert (await downloaded.value).suggested_filename=='report.csv'
        await l('.file-card').nth(1).get_by_label('Предпросмотр').click();await expect(l('.preview-frame')).to_have_attribute('sandbox','');await expect(page.frame_locator('.preview-frame').locator('h1')).to_have_text('Документ');await close('#preview')
        await record('code and artifact downloads, collapse and sandboxed HTML preview')
        await l('#chats [data-menu]').first.click();await click('.menu-item:has-text("Переименовать")')
        await l('#actionBody input').fill('Исследование');await click('#actionBody .primary')
        await expect(l('#crumb')).to_have_text('Исследование')
        await l('#chats [data-menu]').first.click();await click('.menu-item:has-text("Закрепить")')
        await expect(l('#chats')).to_contain_text('Закреплённые')
        await l('#chats [data-menu]').first.click();await click('.menu-item:has-text("В архив")')
        await click('#archived');await expect(l('#chats')).to_contain_text('Исследование')
        await page.keyboard.press('Control+k');await l('#query').fill('Составь таблицу');await click('.list-hit')
        await expect(l('#crumb')).to_have_text('Исследование')
        await click('.assistant [aria-label="Создать ветку"]')
        await expect(l('#crumb')).to_contain_text('Ветка')
        await click('.assistant [aria-label="Повторить ответ"]')
        await expect(l('#stop')).to_be_hidden()
        await expect(l('.assistant .code-block')).to_have_count(1)
        await click('.user [aria-label="Изменить и отправить"]');await l('#actionBody textarea').fill('Исправленный вопрос');await click('#actionBody .primary')
        await expect(l('.user .body')).to_have_text('Исправленный вопрос')
        await expect(l('.assistant .code-block')).to_have_count(1)
        assert len(backend.rows[A])==4
        await record('rename, pin, archive, full-text search, edit/resend, regenerate and branches')
        await prefs('account')
        async with page.expect_download() as downloaded:await click('#export')
        path=await (await downloaded.value).path()
        exported=json.loads(Path(path).read_text());assert len(exported['chats'])==4
        await l('#importFile').set_input_files({'name':'history.json','mimeType':'application/json','buffer':json.dumps(exported).encode()})
        await expect(l('#prefs')).to_be_hidden();assert len(backend.rows[A])==8
        await l('#chats [data-menu]').first.click();await click('.menu-item:has-text("Удалить чат")')
        await click('#actionBody .primary');await expect(l('#actionDialog')).to_be_hidden()
        await page.wait_for_timeout(250);assert len(backend.rows[A])==7
        await record('cloud import/export, revision-checked writes and confirmed deletion')
        for status,label in [('stale','Сервер выключен'),('untrusted','Сервер выключен'),('moved','Сервер онлайн'),('offline','Сервер выключен')]:
            backend.lookup=status;await check_server();await expect(l('#serverText')).to_have_text(label)
            if status in ('offline','stale','untrusted'):await expect(l('#attach')).to_be_disabled()
        await prefs('account');await expect(l('#identity')).to_contain_text('Тестовый профиль');await close()
        await record('lease expiry, denied origin, endpoint rotation and offline account access')
        backend.lookup='online';await check_server()
        await click('#newChat')
        await page.evaluate("""() => {
          const native=window.fetch;
          window.fetch=async (url,options)=>{
            if (!String(url).endsWith('/api/chat')) return native(url,options);
            window.testChatCalls=(window.testChatCalls||0)+1;
            return new Response(new ReadableStream({start(c) {
              c.enqueue(new TextEncoder().encode(JSON.stringify({type:'delta',content:'Ответ 👩🏽‍💻'})+'\\n'));
              options.signal.addEventListener('abort',()=>c.error(new DOMException('Stopped','AbortError')),{once:true});
            }}));
          };
        }""")
        await l('#prompt').fill('Остановить');await l('#prompt').press('Enter');await l('#prompt').press('Enter')
        await expect(l('.stream-tail')).to_contain_text('Ответ')
        await click('#stop');await expect(l('#stop')).to_be_hidden()
        assert await page.evaluate('window.testChatCalls')==1
        await expect(l('.assistant .body')).to_have_text('Ответ 👩🏽‍💻')
        backend.conflict=True
        await l('#prompt').fill('Конфликт');await l('#prompt').press('Enter')
        await expect(l('#foot')).to_contain_text('Сохранение приостановлено')
        assert await page.evaluate('window.testChatCalls')==1
        await record('immediate stop, partial preservation, duplicate prevention and revision conflict')
        await prefs('account');await click('#logout');await expect(l('#accountName')).to_have_text('Гостевой режим')
        await expect(l('#messages article')).to_have_count(0)
        backend.conflict=False;backend.oauth_user=B
        await prefs('account');await click('#login');await expect(l('#accountName')).to_have_text('Тестовый профиль')
        await expect(l('#chats')).to_contain_text('Здесь появятся');await expect(l('#messages article')).to_have_count(0)
        await record('sign-out cleanup and isolation of a second cloud account')
        await prefs('account');await click('#logout');await expect(l('#accountName')).to_have_text('Гостевой режим')
        await page.goto(base+'?error=access_denied&error_description=fixture')
        await expect(l('#noticeText')).to_contain_text('отменён')
        assert '?' not in page.url
        await record('OAuth denial and callback URL cleanup')
        await page.emulate_media(reduced_motion='reduce')
        await page.evaluate("document.getElementById('welcome').classList.add('enter')")
        assert await l('#welcome').evaluate("e=>parseFloat(getComputedStyle(e).animationDuration)<0.001")
        await record('system reduced motion')
        assert not errors,errors
        assert not console,console
        assert not backend.problems,backend.problems
        return {'browser':browser_name,'version':browser.version,'checks':tests,'layouts':layouts,'page_errors':errors,'console_errors':console}
    except Exception:
        out.mkdir(parents=True,exist_ok=True)
        await page.screenshot(path=str(out/('failure-'+browser_name+'.png')))
        print('failed after:',tests,'page errors:',errors,'console:',console,'fixture:',backend.problems,flush=True)
        raise
    finally:
        await ctx.close();await browser.close()

async def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--browser',choices=['chromium','firefox'],default='chromium');parser.add_argument('--out',type=Path,default=ROOT/'test-results')
    args=parser.parse_args()
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        async with async_playwright() as p:
            result=await suite(p,args.browser,f'http://127.0.0.1:{server.server_port}/Axion_AI/',args.out)
            args.out.mkdir(parents=True,exist_ok=True)
            (args.out/(args.browser+'.json')).write_text(json.dumps(result,indent=2,ensure_ascii=False))
    finally:server.shutdown()

if __name__=='__main__':asyncio.run(main())
