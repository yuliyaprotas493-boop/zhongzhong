"""Built application gate: real Vue + K3 + browser, simulated SSE only.
Never contacts a model or uses real player data. Not a creative-quality test.
Run against the static release server (127.0.0.1:4192), or the standalone file.
"""
import json, os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ORIGIN = 'http://127.0.0.1:4192'
FIX = Path(__file__).parent / 'fixtures' / 'egi-r4'

def fixture(name):
    return json.loads((FIX / (name + '.json')).read_text())

def scene(props):
    return {'type': 'Scene', 'props': props}

def fence(node):
    return '\n```wanshi-ui\n' + json.dumps({'schema':'wanshi-composition','version':1,'root':node},ensure_ascii=False) + '\n```\n'

# Single fence contains independent local Scenes; no submitIntent or world write.
art = fixture('art-composition')[0]
allocation = fixture('multi-allocation')
motion = fixture('tidal-cycle')
response = '他铺开三张试验图，以下均为假设。' + fence({'type':'Column','children':[scene(art),scene(allocation),scene(motion)]}) + '他收起了笔。'
recovery_response = '他铺开两张试验图。' + fence({'type':'Column','children':[scene(art),{'type':'Unknown'},scene(allocation),{'type':'Button','props':{'label':'确认剧情','action':{'type':'submitIntent','value':'确认行动'}}}]}) + '图纸之外的正文保留。'
api = {'activeId':'fixture','items':[{'id':'fixture','name':'fixture','url':'https://model.invalid/v1','key':'offline-fixture-only','model':'offline','enabled':True}]}
state = dict(genre='wuxia',phase='life',step=1,character={'姓名':'林叶'},stats={'health':60},messages=[dict(role='assistant',content='桌上有几张图纸。')],decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
saves = dict(activeId='one',slots=[dict(id='one',name='EGI 离线验收',savedAt='2026-11-11T00:00:00Z',state=state)])

def run(browser, artifact, mode, meta=False, compat=False, recovery=False):
    context = browser.new_context(viewport={'width':375,'height':812},is_mobile=True,has_touch=True,service_workers='block',reduced_motion='reduce')
    page = context.new_page(); page.set_default_timeout(15000)
    errors=[]; leaks=[]; calls=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    def route(r):
        req=r.request; u=urlsplit(req.url)
        if req.url.startswith(ORIGIN+'/'):
            if artifact=='single' and u.path=='/':
                return r.fulfill(path='Zhongzhong.html',content_type='text/html')
            return r.continue_()
        if u.hostname=='model.invalid':
            headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
            if req.method=='OPTIONS': return r.fulfill(status=204,headers=headers)
            if req.method=='POST' and u.path=='/v1/chat/completions':
                packet=req.post_data_json; calls.append(packet)
                # Test fixtures return predictable content, not a generated work.
                content='这是场外说明。' if meta else ('他还在等答复。\n[选] 接下报告 :: 周末做访谈\n[选] 先问清条件 :: 问明署名\n[定] 确认' if compat else recovery_response if recovery else response)
                if artifact=='single' and not meta and not compat: content=content.replace('\n```\n', '```\n', 1)
                if packet.get('stream'):
                    chunks=[{'choices':[{'index':0,'delta':{'content':content},'finish_reason':None}]},{'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]}]
                    return r.fulfill(status=200,content_type='text/event-stream',headers=headers,body=''.join('data: '+json.dumps(x,ensure_ascii=False)+'\n\n' for x in chunks)+'data: [DONE]\n\n')
                return r.fulfill(json={'choices':[{'message':{'role':'assistant','content':content},'finish_reason':'stop'}]},headers=headers)
        leaks.append(req.url); r.abort()
    page.route('**/*',route)
    seed={'wanshi.saves.v1':json.dumps(saves,ensure_ascii=False),'wanshi.apis.v1':json.dumps(api),'wanshi.egi-mode.v1':mode,'wanshi.egi-presentation.v1':'1' if mode=='joint' else '0'}
    page.add_init_script('if(!sessionStorage.egiSeed){sessionStorage.egiSeed="1";for(const [k,v] of Object.entries('+json.dumps(seed,ensure_ascii=False)+'))localStorage.setItem(k,v)}')
    try:
        page.goto(ORIGIN+'/')
        page.locator('.resume:visible,.feed:visible').first.wait_for()
        if page.locator('.resume').is_visible(): page.locator('.resume').tap()
        feed=page.locator('.feed:visible').first
        feed.wait_for()
        page.locator('.composer textarea').fill('测试模式，请说明图纸。' if meta else '我看看这三张图纸。')
        page.locator('.send-btn').tap()
        if meta:
            feed.get_by_text('这是场外说明。',exact=False).first.wait_for()
        elif compat:
            feed.get_by_text('他还在等答复。',exact=False).first.wait_for()
        elif recovery:
            feed.get_by_text('图纸之外的正文保留。',exact=False).first.wait_for()
            expect(feed.locator('.story-composition .g-scene-wrap')).to_have_count(2)
        else:
            expect(feed.locator('.g-scene-wrap')).to_have_count(3)
            feed.get_by_text('他收起了笔。',exact=False).first.wait_for()
        # Wait for completed transport rather than testing a provisional VNode.
        expect(page.locator('.stop-btn:visible')).to_have_count(0)
        assert calls, 'no intercepted request'
        sys_text='\n'.join(str(m.get('content','')) for m in calls[0].get('messages',[]) if m.get('role')=='system')
        # Since RC3 the expression contract is always supplied for story turns.
        # Legacy presentation settings must not suppress or duplicate it.
        expected=not meta
        assert len(calls)==1
        assert sys_text.count('能力签名仅是参考')==int(expected), (artifact,mode,meta,'signature count')
        assert sys_text.count('表达创作参考（非世界事实')==int(expected), (artifact,mode,meta,'knowledge count')
        if meta:
            assert '场外只读' in sys_text and not calls[0].get('tools')
        assert ('能力签名仅是参考' in sys_text)==expected, (artifact,mode,meta,'signature admission mismatch')
        assert ('表达创作参考（非世界事实' in sys_text)==expected, (artifact,mode,meta,'knowledge admission mismatch')
        if compat:
            n=len(calls)
            option=feed.get_by_role('button',name='接下报告',exact=True)
            expect(option).to_be_visible()
            expect(feed.get_by_role('button',name='确认',exact=True)).to_have_count(0)
            composer=page.locator('.composer textarea')
            composer.fill('我的原有草稿')
            option.click()
            expect(composer).to_have_value('我的原有草稿')
            composer.fill('')
            option.click()
            expect(composer).to_have_value('接下报告：周末做访谈')
            assert len(calls)==n,'draft recovery must not send'
        elif recovery:
            n=len(calls)
            # Locally pruned siblings now stay within the validated primary tree.
            panel=feed.locator('.story-composition')
            expect(panel).to_have_count(1)
            assert 'Unknown' not in panel.inner_text() and '暂不可用' in panel.inner_text()
            assert '此处暂无可提交的行动' in panel.inner_text()
            expect(panel.get_by_text('确认剧情',exact=True)).to_have_count(0)
            a,b=[panel.locator('.g-scene-wrap').nth(i) for i in range(2)]
            expect(a.locator('.g-scene-readouts dd')).to_have_text('40 %')
            a.get_by_label('闸门开度',exact=True).press('End')
            expect(a.locator('.g-scene-readouts dd')).to_have_text('80 %')
            expect(b.locator('.g-scene-readouts dd').first).to_have_text('30 袋')
            expect(panel.get_by_role('button',name='确认剧情',exact=True)).to_have_count(0)
            assert len(calls)==n, 'recovery must not send'
            page.reload()
            page.locator('.resume:visible,.feed:visible').first.wait_for()
            if page.locator('.resume').is_visible(): page.locator('.resume').tap()
            panel=page.locator('.feed:visible .story-composition')
            expect(panel.locator('.g-scene-wrap')).to_have_count(2)
            a=panel.locator('.g-scene-wrap').first
            expect(a.locator('.g-scene-readouts dd')).to_have_text('40 %')
            a.get_by_label('闸门开度',exact=True).press('End')
            expect(a.locator('.g-scene-readouts dd')).to_have_text('80 %')
            assert len(calls)==n, 'reopen recovery must not send'
        elif not meta:
            n=len(calls)
            a,b,c=[feed.locator('.g-scene-wrap').nth(i) for i in range(3)]
            expect(a.locator('.g-scene-legend')).to_be_visible()
            expect(a.locator('.g-scene-readouts dd')).to_have_text('40 %')
            # Use keyboard range interaction; this goes through the actual DOM/Vue handler.
            slider=a.get_by_label('闸门开度',exact=True);slider.press('End')
            expect(a.locator('.g-scene-readouts dd')).to_have_text('80 %')
            expect(b.locator('.g-scene-readouts dd').first).to_have_text('30 袋')
            b.get_by_role('button',name='比较运粮方案',exact=True).click()
            b.get_by_role('button',name='预演',exact=True).first.click()
            expect(b.locator('.g-scene-readouts dd').first).to_have_text('60 袋')
            b.get_by_role('button',name='撤销预演',exact=True).click()
            expect(b.locator('.g-scene-readouts dd').first).to_have_text('30 袋')
            b.get_by_label('每船往返次数').press('ArrowRight')
            b.get_by_label('每船往返次数').press('ArrowLeft')
            expect(b.get_by_role('button',name='预演',exact=True)).to_have_count(0)
            c.get_by_label('定位演示阶段').select_option('2')
            expect(c.locator('.g-scene-readouts dd').first).to_have_text('24 步')
            c.get_by_role('button',name='复原',exact=True).click()
            expect(c.locator('.g-scene-readouts dd').first).to_have_text('0 步')
            c.get_by_role('button',name='播放',exact=True).click()
            expect(c.get_by_role('button',name='暂停',exact=True)).to_be_visible()
            page.wait_for_function("Number(document.querySelector('.g-scene-scrub')?.value)>0")
            c.get_by_role('button',name='暂停',exact=True).click()
            for width in (320,375,640):
                page.set_viewport_size({'width':width,'height':812})
                assert feed.locator('.g-scene-wrap').evaluate_all('els=>els.every(e=>e.scrollWidth<=e.clientWidth+2)'),(artifact,mode,width)
            assert len(calls)==n,'local controls triggered a model request'
            assert feed.locator('[data-invalid-count],[data-relation-invalid-count]').count()==0
            assert 'wanshi-composition' not in feed.inner_text()
            page.reload()
            page.locator('.resume:visible,.feed:visible').first.wait_for()
            if page.locator('.resume').is_visible(): page.locator('.resume').tap()
            expect(page.locator('.feed:visible .g-scene-wrap')).to_have_count(3)
            assert len(calls)==n,'history reload triggered a model request'
        assert not errors and not leaks,(errors,leaks)
        print('PASS',artifact,mode,'meta' if meta else 'story',len(calls),'simulated HTTP requests')
    finally:
        context.close()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
    try:
        run(browser,'web','off')
        run(browser,'web','joint')
        run(browser,'web','joint',meta=True)
        run(browser,'single','joint')
        run(browser,'web','joint',compat=True)
        run(browser,'web','joint',recovery=True)
    finally:
        browser.close()
