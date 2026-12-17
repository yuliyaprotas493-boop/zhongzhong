#!/usr/bin/env python3
"""Playwright, same authorized local fixture bytes for each standalone; no model or external access."""
import hashlib, json, mimetypes, os, sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from playwright.sync_api import expect

ORIGIN='https://m18-typed-fixture.invalid'
API='https://m18-typed-model.invalid/v1'
SENT='请给我这一页可试算的局部安排，先不提交。'
START='晨钟响了。'
END='你可以自己拨弄，尚未写入世界。'
NUMBER='路口数量'
BOOLEAN='防护转换'
TEXT='本地档号'
ZERO='零个路口'
ONE='两个路口'
BNO='不启用转换'
BYES='启用转换'
TNO='档号零'
TYES='档号一'
GUARD='仅在确实选择非两个路口后可见。'
GUIDE='先选择路口数量，这里会更新。'
BOOL_GUARD='你确认了不启用防护转换。'
CHOICE_LABELS=(NUMBER,BOOLEAN,TEXT)
METRICS=('数量联动','未启用组成','字符串精确','类型不混用')
def ref(k): return {'ref':k}
def lit(v): return {'literal':v}
def op(k,*args): return {'op':k,'args':list(args)}
def sb(typ,title,key,pairs):
    return {'type':typ,'props':{'label':title,'name':key,'options':[{'label':lbl,'value':val} for lbl,val in pairs]},'bind':{'value':{'state':key}}}
def metric(a,e):
    return {'type':'Metric','props':{'label':a},'bind':{'value':{'expression':e}}}
tree={'schema':'wanshi-composition','version':1,'state':{'corner_count':2,'protected_mode':True,'tag_text':'1'},
      'root':{'type':'Column','children':[
        sb('Radio',NUMBER,'corner_count',[(ONE,'2'),(ZERO,'0')]),
        sb('Radio',BOOLEAN,'protected_mode',[(BYES,'true'),(BNO,'false')]),
        sb('Select',TEXT,'tag_text',[(TYES,'1'),(TNO,'0')]),
        metric(METRICS[0],op('if',op('eq',ref('corner_count'),lit(0)),lit(0),lit(24))),
        metric(METRICS[1],op('if',op('eq',ref('protected_mode'),lit(False)),lit(0),lit(9))),
        metric(METRICS[2],op('if',op('eq',ref('tag_text'),lit('0')),lit(7),lit(11))),
        metric(METRICS[3],op('if',op('eq',ref('tag_text'),lit(0)),lit(100),lit(11))),
        {'type':'Text','props':{'text':GUARD},'when':op('neq',ref('corner_count'),lit(2))},
        {'type':'Text','props':{'text':GUIDE},'when':op('eq',ref('corner_count'),lit(''))},
        {'type':'Text','props':{'text':BOOL_GUARD},'when':op('eq',ref('protected_mode'),lit(False))},
        {'type':'Button','props':{'label':'试算结束后确认','action':{'type':'submitIntent','value':'确认这样安排'}}}
      ]}}
answer=START+'\n\n'+'~~~wanshi-ui\n'+json.dumps(tree,ensure_ascii=False,separators=(',',':'))+'\n~~~\n\n'+END
answer=answer.replace('~~~','\x60\x60\x60')
state=dict(genre='xianxia',phase='life',step=1,character={'姓名':'林叶'},stats=dict(
    health=60,wealth=30,mood=60,wisdom=40,bond=30),messages=[dict(role='assistant',content='石桥等候。',protocol=2,wireFraming=2)],
    decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
save=dict(activeId='fixture',slots=[dict(id='fixture',name='验收',savedAt='2026-12-16T00:00:00Z',state=state)])
pref=dict(activeId='fixture',items=[dict(id='fixture',name='仅本地拦截',url=API,key='fixture-offline-only',model='local',enabled=True)])
seed={'wanshi.saves.v1':json.dumps(save,ensure_ascii=False),'wanshi.apis.v1':json.dumps(pref)}
def hexsha(content): return hashlib.sha256(content).hexdigest()
def last_tail(p): return p.locator('body').inner_text()[-500:]
def check(browser,target,version,width):
    pctx=browser.new_context(viewport=dict(width=width,height=844),is_mobile=width<500,has_touch=width<500,service_workers='block')
    p=pctx.new_page()
    p.set_default_timeout(10000)
    p.add_init_script("if(!sessionStorage.initial){sessionStorage.initial='1';for(const [k,v] of Object.entries("+json.dumps(seed)+"))localStorage.setItem(k,v)}")
    page_errors=[]; blocked=[]; intercepted=[]
    p.on('pageerror',lambda err: page_errors.append(str(err)[:240]))
    def route(r):
        req=r.request
        parsed=urlsplit(req.url)
        if req.url.startswith(ORIGIN+'/'):
            asset=(target.parent/parsed.path.lstrip('/')).resolve() if parsed.path!='/' else target
            if asset.is_relative_to(target.parent) and asset.is_file():
                return r.fulfill(path=str(asset),content_type=mimetypes.guess_type(asset.name)[0] or 'application/octet-stream')
            return r.fulfill(status=404)
        if req.url==API+'/chat/completions':
            hdr={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
            if req.method=='OPTIONS': return r.fulfill(status=204,headers=hdr)
            if req.method=='POST':
                intercepted.append(req.post_data_json.get('stream'))
                assert len(intercepted)==1, 'unexpected second POST'
                frames=[{'choices':[{'index':0,'delta':{'content':answer[i:i+31]},'finish_reason':None}]} for i in range(0,len(answer),31)]
                frames.append({'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]})
                return r.fulfill(status=200,headers=hdr,content_type='text/event-stream',body=''.join('data: '+json.dumps(f,ensure_ascii=False)+'\n\n' for f in frames)+'data: [DONE]\n\n')
        blocked.append((req.method,parsed.hostname))
        return r.abort()
    pctx.route('**/*',route)
    def readout(label):
        metric=p.locator('.g-metric').filter(has=p.get_by_text(label,exact=True)).last
        return metric.locator('.g-metric-value').inner_text(timeout=6000)
    def authority():
        return p.evaluate("""async()=> new Promise((resolve,reject)=>{
  const req=indexedDB.open('wanshi'); req.onerror=()=>reject(req.error);req.onsuccess=()=>{
    const db=req.result; const tx=db.transaction('kv','readonly'); const rv=tx.objectStore('kv').get('saves');
    rv.onerror=()=>reject(rv.error);rv.onsuccess=()=>{db.close();const x=rv.result;resolve(typeof x==='string'?x:JSON.stringify(x??null))};
  }
})""")
    try:
        p.goto(ORIGIN+'/')
        inp=p.locator('.composer textarea').first;inp.fill(SENT);inp.press('Enter')
        p.get_by_text(END,exact=True).last.wait_for()
        expect(p.locator('.composer textarea').first).to_be_enabled()
        for t in [ZERO,BNO]:
            expect(p.get_by_role('radio',name=t,exact=True)).to_be_visible()
        baseline_before=authority()
        assert baseline_before and baseline_before!='null','missing authority'
        no_initial_radio=not any(p.get_by_role('radio',name=t,exact=True).is_checked() for t in [ZERO,ONE,BNO,BYES])
        unset_guard=p.get_by_text(GUARD,exact=True).count()>0
        explicit_blank_guide=p.get_by_text(GUIDE,exact=True).count()>0
        initial_bool_guard=p.get_by_text(BOOL_GUARD,exact=True).count()>0
        at_initial={m:readout(m) for m in METRICS}
        for t in [ONE,BYES,ZERO,BNO]:
            if width<500: p.get_by_text(t,exact=True).tap()
            else: p.get_by_text(t,exact=True).click()
            expect(p.get_by_role('radio',name=t,exact=True)).to_be_checked()
        expect(p.get_by_role('combobox',name=TEXT)).to_be_visible()
        p.get_by_role('combobox',name=TEXT).select_option('0')
        clicked={m:readout(m) for m in METRICS}
        chosen_guard=p.get_by_text(GUARD,exact=True).count()>0
        explicit_guide_after=p.get_by_text(GUIDE,exact=True).count()>0
        bool_guard_after=p.get_by_text(BOOL_GUARD,exact=True).count()>0
        after_actions=authority()
        p.reload()
        p.get_by_text(END,exact=True).last.wait_for()
        expect(p.get_by_role('radio',name=ZERO,exact=True)).to_be_checked()
        expect(p.get_by_role('radio',name=BNO,exact=True)).to_be_checked()
        expect(p.get_by_role('combobox',name=TEXT)).to_have_value('0')
        after_refresh={m:readout(m) for m in METRICS}
        assert clicked==after_refresh
        assert no_initial_radio and explicit_blank_guide and not explicit_guide_after and not initial_bool_guard,(at_initial,explicit_blank_guide,explicit_guide_after,initial_bool_guard)
        assert bool_guard_after == (version!='baseline'),bool_guard_after
        target_pair = ['24','9'] if version=='baseline' else ['0','0']
        assert list(clicked.values())==target_pair+['7','11'],clicked
        assert chosen_guard and (unset_guard == (version!='guard-fixed')),(unset_guard,chosen_guard)
        assert not page_errors and not blocked and intercepted==[True],(page_errors,blocked,intercepted)
        assert baseline_before==after_actions==authority(),'authority unexpectedly changed'
        return dict(version=version,viewport=width,sha256=hexsha(target.read_bytes()),initial=at_initial,
                    clicked=clicked,afterRefresh=after_refresh,initialGuardVisible=unset_guard,selectedGuardVisible=chosen_guard,
                    explicitBlankGuideBefore=explicit_blank_guide,explicitBlankGuideAfter=explicit_guide_after,falseGuardBefore=initial_bool_guard,falseGuardAfter=bool_guard_after,
                    selectsPersisted=True,worldUnchanged=True,modelRequests=0,interceptedSyntheticSSEPosts=len(intercepted))
    except Exception:
        print(last_tail(p),file=sys.stderr)
        raise
    finally: pctx.close()
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=['--no-sandbox'])
    for arg in sys.argv[1:]:
        v,path=arg.split('=',1)
        for w in [390,1280]:
            print(json.dumps(check(b,Path(path).resolve(),v,w),ensure_ascii=False),flush=True)
    b.close()

