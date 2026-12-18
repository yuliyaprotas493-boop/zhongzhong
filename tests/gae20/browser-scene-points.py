"""Actual SVG, touch + mouse. Responses are local, never sampled model outputs."""
import argparse, json, math, mimetypes, os, runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
QA=runpy.run_path(str(Path(__file__).with_name("browser-actions.py")))
BASE,POST,digest,write,check=[QA[k] for k in ("BASE","POST","digest","write","check")]
Q="小小的纸鸢正在升空，我该怎样估量它和屋檐的距离？我先在纸上移动它，看看线会怎么倾斜。"
wire={
 "schema":"wanshi-composition","version":1,
 "root": {"type":"Scene","id":"kite","props":{
 "label":"纸上的风","palette":"mineral","presentation":"explore",
 "params":["a=34:9:90:1:横向位置","b=28:8:61:0.5:下移距离","c=0:0:100:1:刻度"],
 "handles":["a|b|纸鸢","unk|k|失效","a|c|重叠","c|c|重名"],
 "objects":["line,6,69,94,69,p1","line,14,65,$a,$b,p2",
  "poly,7,62,14,55,21,62,p2","rect,10,62,8,7,p1",
  "poly,$a,sub($b;7),add($a;6),$b,$a,add($b;7),sub($a;6),$b,p3",
  "circle,$a,$b,3,p2"],
 "readouts":["横向间隔|sub($a;14)|米","高出檐角|sub(65;$b)|米"]
 }}}
fence=chr(96)*3
reply="他把小小的屋顶画在纸的左下角。\n"+fence+"wanshi-ui\n"+json.dumps(wire,ensure_ascii=False)+"\n"+fence+"\n她指向屋檐问，明天还能见到它吗？\n"+"那个人笑了笑。\n"*6
def run(browser,app,out,width):
    touch=width<500
    ctx=browser.new_context(viewport=dict(width=width,height=844 if touch else 900), is_mobile=touch,has_touch=touch,service_workers='block')
    page=ctx.new_page()
    page.set_default_timeout(6000)
    QA['seed'](page)
    row=dict(case='direct',width=width,status='failed',blocked=[],errors=[],samples=[],posts=0)
    page.on("pageerror",lambda e:row['errors'].append(str(e)[:200]))
    def route(rt):
        req=rt.request; url=urlsplit(req.url)
        if req.url.startswith(BASE+'/'):
            path=app if url.path=='/' else (app.parent/url.path.lstrip('/')).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
        if req.url==POST and req.method in ('OPTIONS','POST'):
            h={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
            if req.method=='OPTIONS':return rt.fulfill(status=204,headers=h)
            row['posts']+=1
            if row['posts']==1:
                check(req.post_data_json['messages'][-1]['content'].find(Q)>=0,'did not capture the request text')
                row['supplied']='handles' in req.post_data
                check(row['supplied'],'missing Scene handle contract')
                return rt.fulfill(status=200,headers=h,content_type='text/event-stream',body=QA['stream'](reply))
        row['blocked'].append(req.method+' '+str(url.hostname))
        return rt.abort()
    ctx.route('**/*',route)
    cdp=ctx.new_cdp_session(page)
    def tap(x):
        (x.tap if touch else x.click)()
    feed=page.locator('.feed:visible').first
    group=feed.locator('.g-scene-wrap').first
    point=group.locator('.g-scene-grip')
    def sample(name,expectXY=None):
        page.wait_for_timeout(85)
        s=group.evaluate("""g=>{
          const dot=g.querySelector('.g-scene-grip'),el=g.querySelector('svg.g-scene-view');
          const v=el.getScreenCTM(),p=dot.transform.baseVal.getItem(0).matrix;
          const line=g.querySelector('svg line[x1="14"]');
          const xy=[p.e,p.f];
          const s = new DOMPoint(...xy).matrixTransform(v);
          return {xy, client:[s.x,s.y],scale:v.a,
           line:line&&[+line.getAttribute("x2"),+line.getAttribute("y2")],
           sliders:[...g.querySelectorAll('input[type=range]')].slice(0,2).map(i=>+i.value),
           cells:[...g.querySelectorAll('dd')].map(i=>i.innerText),
           scroll:g.closest('.feed').scrollTop,
           target:!!document.elementFromPoint(s.x,s.y)?.closest('.g-scene-grip'),
           overflow:document.documentElement.scrollWidth-innerWidth}
        }""")
        s['stage']=name;row['samples'].append(s)
        xy=s['xy']
        check(s['line']==s['sliders']==xy and s['overflow']<=1, 'coordinate, line or range disagreed')
        check(len(s['cells'])==2 and all(str(v) in cell for v,cell in zip([xy[0]-14,65-xy[1]],s['cells'])),'distance and line disagree')
        if expectXY:check(xy==expectXY,'expected '+str(expectXY)+' saw '+str(xy))
        return s
    def event(which,x,y):
        if touch:
            return cdp.send('Input.dispatchTouchEvent',{'type':'touch'+which,'touchPoints':[] if which in ('End','Cancel') else [{'x':x,'y':y,'id':1}]})
        if which=='Start':page.mouse.move(x,y);page.mouse.down()
        elif which=='Move':page.mouse.move(x,y)
        else:page.mouse.up()
    try:
        page.goto(BASE+'/')
        page.locator('.resume:visible,.feed:visible').first.wait_for()
        if page.locator('.resume').is_visible():tap(page.locator('.resume'))
        feed.wait_for()
        page.locator('.composer textarea').fill(Q)
        page.wait_for_timeout(1320);tap(page.locator('.send-btn:visible'))
        expect(point).to_have_count(1);page.locator('.stop-btn:visible').wait_for(state='hidden')
        page.wait_for_timeout(310)
        group.evaluate("g=>g.querySelector('svg').scrollIntoView({block:'center',behavior:'instant'})")
        a=sample('start',[34,28])
        check(a['target'],'point obscured')
        x,y=a['client'];scale=a['scale']
        event('Start',x,y)
        for i in range(1,11):
            event('Move',x+2.8*i*scale,y+1.6*i*scale)
            page.wait_for_timeout(24)
            if i==5:sample('live',[48,36])
        event('End',x+28*scale,y+16*scale)
        b=sample('release',[62,44])
        page.screenshot(path=str(out/f'{width}.png'))
        point.press('ArrowRight');point.press('ArrowUp')
        c=sample('keys',[63,43.5])
        x,y=c['client']
        event('Start',x,y);event('Move',x-12*scale,y+10*scale)
        sample('cancel-live',[51,53.5])
        if touch:event('Cancel',x,y)
        else:page.keyboard.press('Escape');page.mouse.up()
        sample('cancelled',[63,43.5])
        group.get_by_role('slider',name='横向位置').press('ArrowRight')
        sample('range',[64,43.5])
        tap(group.get_by_role('button',name='复原',exact=True))
        sample('reset',[34,28])
        if touch:
            group.evaluate("g=>g.querySelector('svg').scrollIntoView({block:'center',behavior:'instant'})")
            v=sample('vertical-touch-start',[34,28])
            x,y=v['client']
            event('Start',x,y)
            event('Move',x+1*scale,y+9*scale)
            check(sample('vertical-held-1',[35,37])['scroll']==v['scroll'],'vertical handle scrolled the reader')
            event('Move',x+2*scale,y+20*scale)
            check(sample('vertical-held-2',[36,48])['scroll']==v['scroll'],'vertical handle scrolled the reader')
            event('End',x+2*scale,y+20*scale)
            sample('vertical-released',[36,48])
            tap(group.get_by_role('button',name='复原',exact=True))
            group.evaluate("g=>g.querySelector('svg').scrollIntoView({block:'center',behavior:'instant'})")
            t=sample('page-touch',[34,28])
            x,y=t['client'];x+=35*scale
            event('Start',x,y)
            for i in range(1,9):
                event('Move',x,y-i*12);page.wait_for_timeout(35)
            event('End',x,y-96)
            s=sample('page-scroll',[34,28])
            check(s['scroll']>t['scroll']+20,'ordinary scroll captured by drawing')
        check(row['posts']==1 and not row['blocked'] and not row['errors'],'page or network failure')
        row['status']='ok'
    except Exception as error:
        row['message']=str(error)[:540]
        page.screenshot(path=str(out/f'{width}-error.png'))
        (out/f'{width}.html').write_text(page.content(),encoding='utf-8')
    finally:
        ctx.close()
    return row
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--app',type=Path,default=Path('dist/index.html'));p.add_argument('--out',required=True,type=Path)
    p.add_argument('--width',type=int,action='append')
    args=p.parse_args(); app=args.app.resolve();out=args.out.resolve();out.mkdir(parents=True,exist_ok=False)
    report=dict(test='offline, not model inference or real-device results',appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),fixtureSha256=digest(reply.encode()),rows=[])
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-background-networking'])
        report['chromium']=b.version
        for w in args.width or (390,320,1440):
            a=run(b,app,out,w);report['rows'].append(a);write(out/'report.json',report)
            print(w,a['status'],a.get('message',''),flush=True)
        b.close()
    if any(s['status']!='ok' for s in report['rows']): raise SystemExit(1)

