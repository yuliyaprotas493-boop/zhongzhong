"""Packaged M18; unrelated authored-score shapes + plain fiction. All model turns are synthetic SSE.
Browser audio decoders are real. Speech availability events are local stubs."""
import argparse, json, mimetypes, runpy
from pathlib import Path
from urllib.parse import unquote, urlsplit
from playwright.sync_api import expect, sync_playwright

S=runpy.run_path(str(Path(__file__).with_name("m18-joint-browser.py")))
SITE,API,D=S['SITE'],S['API'],S['D']
def media(title,notes,kind='audio',asset='model-score'):
    return {'type':'Media','props':{'kind':kind,'asset':asset,'label':title,'alt':'短音轨不是必需线索。','score':notes}}
TITLE_A='空陶的三次余响'
TITLE_B='望远镜归零前'
AFTER_A='陶匠收回了手。窗外还没亮。'
AFTER_B='南天被仪器照成了一线淡蓝。'
ONLY='掌灯的人看过名单，一个字也没说。'
A=[[0,820,50,.67,'pluck'],[190,1200,62,.53,'bell'],[810,1100,65,.46,'bell'],[1640,1810,57,.54,'tone']]
B=[[0,1980,36,.44,'air'],[560,1280,53,.43,'tone'],[1710,900,60,.52,'pluck'],[2550,480,70,.38,'bell']]
TRACE=S['TRACE']+"""
window.scoreAudit = {};
const savedCreate = URL.createObjectURL.bind(URL);
URL.createObjectURL = b => { const u = savedCreate(b); if(b.type==='audio/wav') window.scoreAudit[u]=b; return u; }
const activeVoice={lang:'zh-CN',name:'离线语音桩',voiceURI:'fixture-voice',localService:true};
window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
Object.defineProperty(window,'speechSynthesis',{value:{
 speaking:false,pending:false,
 getVoices(){return [activeVoice]}, addEventListener(){},removeEventListener(){},
 speak(u){this.u=u;this.speaking=true;queueMicrotask(()=>u.onstart?.())},
 cancel(){this.speaking=false;this.u?.onend?.();this.u=null}
}});
"""
def run(br,app,width,out):
    mobile=width==390
    ctx=br.new_context(viewport={'width':width,'height':844 if mobile else 900},has_touch=mobile,is_mobile=mobile,locale='zh-CN',offline=True,service_workers='block')
    page=ctx.new_page();page.set_default_timeout(7600)
    row={'target':app.name,'width':width,'checks':{},'errors':[],'blocked':[]}
    calls=[];check=row['checks']
    page.on('pageerror',lambda e:row['errors'].append(str(e)[:500]))
    page.add_init_script(S['MOCK']+';'+TRACE+";if(location.origin==="+D(SITE)+"&&!sessionStorage.scoreSeed){sessionStorage.scoreSeed=1;for(const [k,v] of Object.entries("+D(S['LOCAL'])+"))localStorage.setItem(k,v);}")
    headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*','access-control-expose-headers':'x-held'}
    html=app/'index.html' if app.is_dir() else app
    def route(r):
        q=r.request;url=urlsplit(q.url)
        if q.url.startswith(SITE+'/') and q.method=='GET':
            f=html if url.path=='/' else (app/unquote(url.path).lstrip('/')).resolve() if app.is_dir() else None
            if f and f.is_file() and (f==html or f.is_relative_to(app)):
                return r.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
            if url.path in ('/favicon.ico','/version.json'):return r.fulfill(status=404)
        if q.url==API and q.method in ('OPTIONS','POST'):
            if q.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
            calls.append(q.post_data_json)
            if len(calls)<=3:return r.fulfill(status=200,headers={**headers,'x-held':'1'},content_type='text/event-stream',body=': held\n\n')
        row['blocked'].append([q.method,url.hostname,url.path]);return r.abort()
    ctx.route('**/*',route)
    feed=page.locator('.feed:visible').first
    press=lambda node: (node.tap if mobile else node.click)()
    def centered(n):
        assert n.evaluate("""async e=>{e.scrollIntoView({block:'center',behavior:'instant'});
          for(let i=0;i<35;i++){await new Promise(requestAnimationFrame);const r=e.getBoundingClientRect();
            if(r.width&&r.height&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))return true;}return false;}""")
        press(n)
    def enter():
        page.locator('.resume:visible,.feed:visible').first.wait_for()
        if page.locator('.resume:visible').count():press(page.locator('.resume:visible').first)
        feed.wait_for()
    def say(prompt,reply):
        page.evaluate('delete window.releaseChunk')
        page.locator('.composer textarea').fill(prompt)
        with page.expect_response(lambda r:r.url==API and r.request.method=='POST'):
            press(page.locator('.send-btn:visible'))
        page.wait_for_function("typeof window.releaseChunk==='function'")
        assert page.evaluate('r=>window.releaseChunk([r,true,"content"])',reply)
        expect(page.locator('.stop-btn:visible')).to_have_count(0)
    def box(title):return feed.locator('.g-media').filter(has=page.get_by_text(title,exact=True))
    def start(title):
        card=box(title);key=card.get_by_role('button',name='试听',exact=True)
        expect(key).to_have_count(1); expect(card.locator('audio')).to_have_count(0)
        centered(key)
        audio=card.locator('audio')
        expect(audio).to_have_count(1)
        audio.evaluate("""e=>new Promise((ok,bad)=>{const p=setInterval(()=>{if(e.currentTime>.12&&!e.paused){clearInterval(p);clearTimeout(t);ok(true)}},30);const t=setTimeout(()=>{clearInterval(p);bad(Error('decoder did not advance'))},4900)})""")
        data=audio.evaluate("""async e=>{
          const u=e.currentSrc, b=window.scoreAudit[u], a=await b.arrayBuffer(), v=new DataView(a);
          const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',a))].map(x=>x.toString(16).padStart(2,'0')).join('');
          let max=0,weighted=0;for(let i=44;i<a.byteLength;i+=2){const k=v.getInt16(i,true);max=Math.max(max,Math.abs(k));weighted+=k*k;}
          return {url:u,hash,bytes:a.byteLength,sampleRate:v.getUint32(24,true),duration:e.duration,max,rms:Math.sqrt(weighted/((a.byteLength-44)/2))};
        }""")
        assert data['url'].startswith('blob:') and data['max']<25000 and data['rms']>350 and data['sampleRate']==24000, data
        return data
    try:
        page.goto(SITE+'/',wait_until='domcontentloaded');enter()
        context={'type':'Disclosure','props':{'label':'观看陶痕细节'},'children':[S['say']('泥纹还有朝内卷起的倒角。')]}
        say('在陶窑里看看学徒是怎么辨认空心陶器的。',S['fence']('clay-room',[media(TITLE_A,A),context])+AFTER_A)
        feed.get_by_text(AFTER_A,exact=True).wait_for()
        key=box(TITLE_A).get_by_role('button',name='试听',exact=True)
        key.evaluate('e=>e.click()') # model/JS cannot simulate user activation.
        expect(feed.locator('audio')).to_have_count(0)
        assert page.evaluate('blobAllocations.length===0')
        sound_a=start(TITLE_A);assert abs(sound_a['duration']-3.51)<.03
        centered(feed.get_by_text('观看陶痕细节',exact=True));expect(feed.get_by_text('泥纹还有朝内卷起的倒角。',exact=True)).to_be_visible()
        centered(box(TITLE_A).get_by_role('button',name='暂停',exact=True))
        expect(box(TITLE_A).locator('audio')).to_have_js_property('paused',True)
        centered(box(TITLE_A).get_by_role('button',name='播放',exact=True))
        expect(box(TITLE_A).locator('audio')).to_have_js_property('paused',False)
        if not mobile:
            feed.get_by_text(AFTER_A,exact=True).dispatch_event('contextmenu',{'clientX':380,'clientY':380,'bubbles':True})
            centered(page.locator('.message-tools.open').get_by_role('button',name='朗读',exact=True))
            expect(box(TITLE_A).locator('audio')).to_have_count(0)
            expect(key).to_have_count(0)
            assert page.evaluate('speechSynthesis.speaking')
            # End this stubbed utterance through the same incoming end callback.
            page.evaluate('speechSynthesis.cancel()')
            expect(key).to_have_count(1)
            check['cueYieldsToNarrationStub']=True
        centered(page.get_by_role('button',name='正文',exact=True));expect(feed).to_have_count(0)
        assert page.evaluate('(u)=>blobRevocations.includes(u)',sound_a['url'])
        centered(page.get_by_role('button',name='叙事',exact=True));enter()
        expect(feed.locator('audio')).to_have_count(0);expect(key).to_have_count(1)
        oversize=media('过量音轨',[[i*180,100,52,.5,'tone'] for i in range(33)])
        mismatch=media('错误类型',B,'video')
        outside=media('不是授权标识',B,'audio','https://example.invalid/not-queried.wav')
        say('看看高原天文台的望远镜怎样归零。',S['fence']('observatory',[S['say']('先看罗盘的旧刻线。'),media(TITLE_B,B),oversize,mismatch,outside])+AFTER_B)
        feed.get_by_text(AFTER_B,exact=True).wait_for(); expect(feed.get_by_text('先看罗盘的旧刻线。',exact=True)).to_be_visible()
        expect(feed.get_by_role('button',name='试听',exact=True)).to_have_count(2)
        assert all(z not in feed.inner_text() for z in ('model-score','not-queried.wav','[[0,1980'))
        sound_b=start(TITLE_B);assert abs(sound_b['duration']-3.09)<.03 and sound_b['hash']!=sound_a['hash']
        page.screenshot(path=str(out/f'{app.name}-{width}-score.png'))
        page.evaluate("window.dispatchEvent(new Event('pagehide'))")
        expect(feed.locator('audio')).to_have_count(0)
        assert page.evaluate('(u)=>blobRevocations.includes(u)',sound_b['url'])
        page.reload(wait_until='domcontentloaded');enter()
        expect(feed.locator('audio')).to_have_count(0)
        expect(feed.get_by_role('button',name='试听',exact=True)).to_have_count(2)
        assert page.evaluate('blobAllocations.length===0 && !JSON.stringify(localStorage).includes("blob:")')
        replay_b=start(TITLE_B);assert replay_b['hash']==sound_b['hash']
        centered(box(TITLE_B).get_by_role('button',name='收起试听',exact=True))
        expect(feed.locator('audio')).to_have_count(0)
        say('这里不要展项，只写名单被传到掌灯人手上的一刹那。',ONLY)
        feed.get_by_text(ONLY,exact=True).wait_for()
        expect(feed.get_by_role('button',name='试听',exact=True)).to_have_count(2)
        assert len(calls)==3 and not row['errors'] and not row['blocked'],row
        assert all(str(x).count('Media(kind:')==1 and str(x).count('原创短声景')==1 for x in calls)
        check.update(gestureBeforeAllocation=True,coexistsWithDisclosure=True,pauseResume=True,releasesOnLeaveBackground=True,
            wrongTypeAndOversizePruned=True,reloadsWithDeterministicAudioNoAutoPlayback=True,proseWithoutAudio=True,
            noExtraCalls=True,cueA={k:v for k,v in sound_a.items() if k!='url'},cueB={k:v for k,v in sound_b.items() if k!='url'})
        row['passed']=True
    except Exception as e:
        row['failure']=str(e)
        try:
            row['tail']=feed.inner_text(timeout=1200)[-1400:]
            page.screenshot(path=str(out/f'{app.name}-{width}-failed.png'))
        except Exception:pass
    finally:
        ctx.close()
    return row

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--chromium',required=True);p.add_argument('--target',type=Path,required=True,action='append')
    p.add_argument('--out',type=Path,required=True);p.add_argument('--width',type=int,action='append')
    a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=a.chromium,headless=True,args=['--no-sandbox'])
        rows=[run(b,t.resolve(),w,a.out) for t in a.target for w in (a.width or [390,1280])];b.close()
    (a.out/'score-browser.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2));print(D(rows))
    raise SystemExit(not all(r.get('passed') for r in rows))
