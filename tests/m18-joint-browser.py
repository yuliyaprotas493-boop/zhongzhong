"""Joint M18 regression: actual packaged Chromium app, isolated model SSE fixture, real local decoders."""
import argparse, json, mimetypes, runpy, subprocess
from pathlib import Path
from urllib.parse import urlsplit, unquote
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://m18-joint.invalid"
API = "https://m18-fixture.invalid/v1/chat/completions"
D = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
MOCK = runpy.run_path(str(ROOT/"tests/gae20/browser-stream-actions.py"))["MOCK"].replace("ENDPOINT", D(API))
MOCK = MOCK.replace("([text, done])", "([text, done, field])").replace("{content:text}", "{[field || 'content']:text}")
TRACE = """
window.blobAllocations = [];
window.blobRevocations = [];
const makeBlob = URL.createObjectURL.bind(URL), dropBlob = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = value => { const url = makeBlob(value); window.blobAllocations.push(url); return url; };
URL.revokeObjectURL = url => { window.blobRevocations.push(url); dropBlob(url); };
"""
SEED = {'genre':'xianxia','phase':'life','step':2,'character':{'姓名':'岑霁'},
        'stats':{'health':60,'wealth':30,'mood':60,'wisdom':40,'bond':30},
        'messages':[{'role':'user','content':'我在桥下借宿。','protocol':2,'wireFraming':2},
                    {'role':'assistant','content':'窗外有风，案上放着一只纸船。','protocol':2,'wireFraming':2}],
        'decisions':[],'dash':{'items':[],'people':[]},'chronicle':{},'chronicleTurns':0,'ended':False,
        'tujian':{'entries':{},'ladders':{}}}
LOCAL = {'wanshi.saves.v1':D({'activeId':'slot-joint','slots':[{'id':'slot-joint','name':'离线联合验收',
           'savedAt':'2026-12-17T00:00:00Z','state':SEED}]}),
         'wanshi.apis.v1':D({'activeId':'fixture','items':[{'id':'fixture','enabled':True,
           'name':'离线回放','url':'https://m18-fixture.invalid/v1','key':'fixture-inert','model':'fixture',
           'models':[{'id':'fixture','enabled':True,'toolUse':False}],'thinking':'low'}]})}
def say(name): return {'type':'Text','props':{'text':name}}
def player(kind, asset, label):
    return {'type':'Media','props':{'kind':kind,'asset':asset,'label':label,'alt':'附件是可选补充。','transcript':['没有原件也能辨认这个场景。']}}
def fence(name, nodes):
    return '\n\n'+chr(96)*3+'wanshi-ui\n'+D({'schema':'wanshi-composition','version':1,
        'root':{'type':'Column','id':name,'children':nodes}})+'\n'+chr(96)*3+'\n\n'
VISIBLE = '北窗透进来一线天光，照亮了纸船。'
TAIL = '她把纸船往里面挪了一指。'
STOPPED = '她听见窗外有人敲了两下。'
def generate(out):
    wav, mp4 = (out/f'm18-fixture-media-no-upload.{ext}' for ext in ('wav','mp4'))
    def ff(*args): subprocess.run(('ffmpeg','-v','error','-y',*args),check=True,timeout=20)
    ff('-f','lavfi','-i','sine=frequency=440:duration=4','-c:a','pcm_s16le',str(wav))
    ff('-f','lavfi','-i','testsrc2=size=256x144:rate=24:duration=4','-c:v','libx264',
       '-pix_fmt','yuv420p','-movflags','+faststart',str(mp4))
    return wav,mp4

def run(browser, app, width, files, out):
    touch = width==390
    profile=browser.new_context(viewport={'width':width,'height':844 if touch else 900},has_touch=touch,is_mobile=touch,
           offline=True,service_workers='block',locale='zh-CN',reduced_motion='reduce' if not touch else 'no-preference')
    page=profile.new_page(); page.set_default_timeout(7800)
    row={'target':app.name,'width':width,'stages':{},'errors':[],'blocked':[],'turnPosts':0}
    calls=[]
    page.on("pageerror",lambda error:row['errors'].append(str(error)[:300]))
    page.add_init_script(MOCK+';'+TRACE+"\nif (location.origin === "+D(SITE)+"&&!sessionStorage.jointSeed){sessionStorage.jointSeed='1';for(const [k,v] of Object.entries("+D(LOCAL)+"))localStorage.setItem(k,v);}")
    html=app/'index.html' if app.is_dir() else app
    headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*','access-control-expose-headers':'x-held'}
    def route(r):
        q=r.request; u=urlsplit(q.url)
        if q.url.startswith(SITE+'/') and q.method=='GET':
            f=html if u.path=='/' else (app/unquote(u.path).lstrip('/')).resolve() if app.is_dir() else None
            if f and f.is_file() and (f==html or f.is_relative_to(app)):
                return r.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
            if u.path in ('/favicon.ico','/version.json'):return r.fulfill(status=404)
        if q.url==API and q.method in ('OPTIONS','POST'):
            if q.method=='OPTIONS': return r.fulfill(status=204,headers=headers)
            calls.append(q.post_data_json);row['turnPosts']=len(calls)
            if len(calls)<=2:return r.fulfill(status=200,headers={**headers,'x-held':'1'},content_type='text/event-stream',body=': held\n\n')
        row['blocked'].append([q.method,u.hostname,u.path]);return r.abort()
    profile.route('**/*',route)
    feed=page.locator('.feed:visible').first
    status=feed.locator('[data-turn-status]')
    stop=page.locator('.stop-btn:visible')
    pause=page.locator('.pause-btn:visible')
    def press(node, scroll=False):
        if scroll:
            assert node.evaluate("""async e=>{e.scrollIntoView({block:'center',behavior:'instant'});
              for(let i=0;i<35;i++){await new Promise(requestAnimationFrame);const r=e.getBoundingClientRect();
                if(r.width&&r.height&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))return true;}return false;}""")
        (node.tap if touch else node.click)()
    def enter():
        page.locator('.resume:visible,.feed:visible').first.wait_for()
        if page.locator('.resume:visible').count():press(page.locator('.resume:visible').first)
        feed.wait_for()
    def expect_stage(code):
        expect(status).to_have_attribute('data-turn-status',code)
        row['stages'][code]=status.inner_text()
    def textseen(text):
        feed.get_by_text(text,exact=True).last.wait_for()
    def release(text='',done=False,field='content'):
        assert page.evaluate('(x)=>window.releaseChunk(x)',[text,done,field])
    def send(text):
        page.evaluate('delete window.releaseChunk')
        page.locator('.composer textarea').fill(text)
        b=page.locator('.send-btn:visible')
        expect(b).to_be_enabled()
        with page.expect_response(lambda r:r.url==API and r.request.method=='POST'):
            press(b)
        stop.wait_for();page.wait_for_function("typeof window.releaseChunk === 'function'")
    def assert_idle():expect(stop).to_have_count(0)
    def pick_and_play(label, file, kind):
        box=feed.locator('.g-media').filter(has_text=label)
        expect(box).to_have_count(1)
        selector=box.get_by_role('button',name='选择本机音频' if kind=='audio' else '选择本机视频')
        expect(selector).to_be_visible()
        with page.expect_file_chooser() as chooser: press(selector,True)
        chooser.value.set_files(file)
        native=box.locator(kind)
        expect(native).to_have_count(1)
        before=native.evaluate('e=>({paused:e.paused,time:e.currentTime,src:e.currentSrc||e.src})')
        assert before['paused'] and before['time']==0 and before['src'].startswith('blob:'),before
        press(box.get_by_role('button',name='播放',exact=True),True)
        native.evaluate("""e=>new Promise((resolve,reject)=>{const t=setInterval(()=>{if(e.currentTime>.1&&!e.paused){clearInterval(t);resolve(true)}},50);setTimeout(()=>{clearInterval(t);reject(Error('decoder did not advance'))},4700)})""")
        data=native.evaluate('e=>({time:e.currentTime,duration:e.duration,width:e.videoWidth||null,ready:e.readyState,src:e.currentSrc})')
        assert data['time']>.1 and data['duration']>3.9 and data['ready']>=2 and (kind!='video' or data['width']==256),data
        row['stages'][kind]=data
        return native
    try:
        page.goto(SITE+'/',wait_until='domcontentloaded');enter()
        send('看看北窗旁有哪些线索。')
        expect_stage('waiting')
        release('按实际线索作答。',field='reasoning_content');expect_stage('reasoning')
        if not touch:
            assert status.locator('.writing-wait i').first.evaluate('e=>getComputedStyle(e).opacity')=='0.75'
        press(pause);expect_stage('paused')
        press(pause);expect_stage('reasoning')
        release(VISIBLE+'\n\n');textseen(VISIBLE);expect(status).to_have_count(0)
        release('不能回到思考面板。',field='reasoning_content')
        page.wait_for_timeout(150);expect(status).to_have_count(0)
        assert '不能回到思考面板' not in feed.inner_text()
        wire=fence('window-media',[say('可以在这里试听或观看自己选的记录。'),
                  player('audio','local-audio','纸船听记'),player('video','local-video','纸船影记'),
                  player('audio','unknown-file','未授权原件')])
        release(wire+TAIL,True);assert_idle();textseen(TAIL)
        expect(feed.locator('audio,video')).to_have_count(0)
        assert page.evaluate('window.blobAllocations.length')==0
        expect(feed.locator('.g-media').filter(has_text='未授权原件').get_by_role('button')).to_have_count(0)
        sound=pick_and_play('纸船听记',files[0],'audio')
        sound_src=sound.evaluate('e=>e.currentSrc')
        clip=pick_and_play('纸船影记',files[1],'video')
        expect(sound).to_have_js_property('paused',True)
        clip_src=clip.evaluate('e=>e.currentSrc')
        press(page.get_by_role('button',name='正文',exact=True));expect(feed).to_have_count(0)
        assert page.evaluate('(urls)=>urls.every(u=>window.blobRevocations.includes(u))',[sound_src,clip_src])
        press(page.get_by_role('button',name='叙事',exact=True));feed.wait_for()
        textseen(TAIL);expect(feed.locator('audio,video')).to_have_count(0)
        assert len(calls)==1
        page.reload(wait_until='domcontentloaded');enter();textseen(TAIL)
        expect(feed.locator('audio,video')).to_have_count(0)
        expect(feed.get_by_role('button',name='选择本机音频')).to_have_count(1)
        expect(feed.get_by_role('button',name='选择本机视频')).to_have_count(1)
        assert not page.evaluate("JSON.stringify(localStorage).includes('m18-fixture-media-no-upload')")
        send('接着听一听窗外。')
        release(STOPPED+'\n\n')
        textseen(STOPPED)
        press(stop);assert_idle();textseen(STOPPED)
        assert len(calls)==2 and not row['blocked'] and not row['errors'],row
        assert sum(s.count('Media(kind:') for s in [str(calls[0])])==1
        row['stages'].update(noAutoStart=True,lateReasonIgnored=True,mediaReleased=True,retainedStory=True,stoppedProse=True)
        row['passed']=True
        page.screenshot(path=str(out/f'{app.name}-{width}.png'))
    except Exception as e:
        row['failure']=str(e)
        try:
            row['tail']=feed.inner_text(timeout=1200)[-900:]
            page.screenshot(path=str(out/f'{app.name}-{width}-failed.png'))
        except Exception: pass
    finally:
        profile.close()
    return row

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--chromium',required=True)
    p.add_argument('--target',type=Path,required=True,action='append')
    p.add_argument('--out',type=Path,required=True)
    p.add_argument('--width',type=int,action='append')
    a=p.parse_args(); a.out.mkdir(parents=True,exist_ok=True)
    files=generate(a.out)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=a.chromium,headless=True,args=['--no-sandbox'])
        rows=[run(browser,target.resolve(),width,files,a.out) for target in a.target for width in (a.width or [390,1280])]
        browser.close()
    (a.out/'joint-browser.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2))
    for row in rows: print(D(row))
    raise SystemExit(not all(row.get('passed') for row in rows))
