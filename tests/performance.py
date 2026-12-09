"""Reproducible Chromium desktop and Android-emulation measurements on local fixtures."""
import argparse
import asyncio
import json
import os
import shutil
import threading
from pathlib import Path
from http.server import ThreadingHTTPServer
from playwright.async_api import async_playwright, expect
from browser import Handler, BackendFixture, ROOT

async def measure(p, device, base):
    kwargs={'headless':True,'args':['--no-sandbox','--disable-dev-shm-usage']}
    executable=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium')
    if executable:kwargs['executable_path']=executable
    b=await p.chromium.launch(**kwargs)
    mobile=device=='Android emulation'
    ctx=await b.new_context(**(p.devices['Pixel 7'] if mobile else {'viewport':{'width':1366,'height':768}}))
    await ctx.route('**/*',BackendFixture().route)
    page=await ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    cdp=await ctx.new_cdp_session(page)
    if mobile:await cdp.send('Emulation.setCPUThrottlingRate',{'rate':4})
    await page.goto(base)
    await expect(page.locator('#serverText')).to_have_text('Сервер онлайн')
    await page.evaluate("document.fonts.ready")
    paint=await page.evaluate("performance.getEntriesByType('paint').map(({name,startTime})=>[name,Math.round(startTime)])")
    await page.evaluate("""() => {
      const messages=Array.from({length:4000},(_,i)=>({role:i%2?'assistant':'user',content:'Сообщение '+i+' · **проверка**.'}));
      localStorage.setItem('axion-pages-guest-v1',JSON.stringify([{id:crypto.randomUUID(),revision:0,title:'Длинная беседа',messages}]));
    }""")
    await page.reload(wait_until='domcontentloaded')
    await expect(page.locator('#messages article')).to_have_count(48)
    await expect(page.locator('.assistant strong').last).to_have_text('проверка')
    history=await page.evaluate("""() => ({ms:Math.round(performance.now()),mounted:document.querySelectorAll('#messages article').length,domNodes:document.querySelectorAll('#messages *').length})""")
    await page.evaluate("window.lastRow=document.querySelector('#messages article:last-child')")
    await page.locator('.earlier').first.click()
    assert await page.locator('#messages article').count()==96
    assert await page.evaluate("window.lastRow===document.querySelector('#messages article:last-child')")
    result=await page.evaluate("""async () => {
      const {Reveal}=await import('./src/stream.js');
      const {LiveMarkdown,markdown}=await import('./src/markdown.js');
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const host=document.getElementById('messages');host.replaceChildren();
      const body=document.createElement('div');body.className='body';host.append(body);
      const long=('Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi.\\n\\n').repeat(2500);
      let start=performance.now();
      markdown(body,long);
      const finalMainMs=performance.now()-start;
      while(body.querySelector('.render-pending'))await frame();
      const finalMs=performance.now()-start;
      if(body.querySelectorAll('p').length!==2500)throw Error('Incomplete long Markdown response');
      // A whole-response snapshot is a supported backend event.
      const live=new LiveMarkdown(body);let output='';
      const render=new Reveal(s=>{output+=s;live.append(s)},()=>live.reset(),'smooth');
      start=performance.now();render.push(long);render.finish();const burstMs=performance.now()-start;
      if(output!==long)throw Error('Snapshot mismatch');
      live.reset();output='';
      const intervals=[];let previous=await frame();
      const fragment='Привет 👩🏽‍💻, проверка текста. ';
      for(let i=0;i<100;i++) {
        const now=await frame();intervals.push(now-previous);previous=now;
        render.push(fragment+(i%8===7?'\\n\\n':''));
      }
      render.finish();intervals.sort((a,b)=>a-b);
      if(output!==Array.from({length:100},(_,i)=>fragment+(i%8===7?'\\n\\n':'')).join(''))throw Error('Missing streamed text');
      const wide='| A | B |\\n|---|---|\\n| '+('word'.repeat(160))+' | B |\\n\\n` `\\n\\n```python\\n'+('print(1); '.repeat(250))+'\\n```';
      markdown(body,wide);
      if(document.documentElement.scrollWidth>innerWidth)throw Error('Horizontal page overflow');
      return {characters:long.length,words:long.trim().split(/\\s+/).length,finalSetupMs:+finalMainMs.toFixed(1),finalMarkdownMs:Math.round(finalMs),burstMs:Math.round(burstMs),p50FrameMs:+intervals[50].toFixed(1),p95FrameMs:+intervals[95].toFixed(1),framesOver25ms:intervals.filter(n=>n>25).length,frames:intervals.length,codeScrolls:body.querySelector('pre').scrollWidth>body.querySelector('pre').clientWidth};
    }""")
    assert result['codeScrolls'] and not errors
    await b.close()
    return {'device':device,'cpuThrottle':4 if mobile else 1,'paintsMs':dict(paint),'history4000':history,'response':result}

async def main():
    parser=argparse.ArgumentParser();parser.add_argument('--out',type=Path,default=ROOT/'test-results');args=parser.parse_args()
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        async with async_playwright() as p:
            results=[]
            for device in ['Desktop','Android emulation']:
                entry=await measure(p,device,f'http://127.0.0.1:{server.server_port}/Axion_AI/')
                results.append(entry);print(json.dumps(entry),flush=True)
            args.out.mkdir(parents=True,exist_ok=True)
            (args.out/'performance.json').write_text(json.dumps(results,indent=2))
    finally:server.shutdown()

if __name__=='__main__':asyncio.run(main())
