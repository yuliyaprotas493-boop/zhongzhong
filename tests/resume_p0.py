"""Restore exactly two legacy P0 encodings without inventing new actions.
P0 synthetic assistant messages below extracted from Chromium IndexedDB after
a completed offline turn; no P0 build or model service needed at release time.
"""
import copy, json, os, sys
from playwright.sync_api import sync_playwright

P0 = {'array': {'role': 'assistant', 'content': '人已过桥。\n```wanshi-ui\n{"schema":"wanshi-composition","version":1,"state":{"行动":"挪开石桥边的木箱。"},"root":{"type":"Column","children":[{"type":"Text","props":{"text":"新一道木箱在桥头。"}},{"type":"Button","props":{"label":"挪木箱","action":[{"type":"submitIntent","value":"确认行动"}]}}]}}\n```\n', 'protocol': 2, 'compositions': [{'validated': True, 'at': 1797194107134, 'state': {'n': {'行动': '挪开石桥边的木箱。'}}, 'stateHash': 'cyq7um'}]}, 'gauge': {'role': 'assistant', 'content': '人已过桥。\n```wanshi-ui\n{"schema":"wanshi-composition","version":1,"state":{"行动":"挪开石桥边的木箱。"},"root":{"type":"Column","children":[{"type":"Gauge","props":{"label":"蓄水","value":60}},{"type":"Text","props":{"text":"新一道木箱在桥头。"}},{"type":"Button","props":{"label":"挪木箱","action":{"type":"submitIntent","value":"确认行动"}}}]}}\n```\n', 'protocol': 2, 'compositions': [{'validated': True, 'at': 1797194110365, 'state': {'n': {'行动': '挪开石桥边的木箱。'}}, 'stateHash': '1ib4fb0'}]}}
URL = (sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:4192').rstrip('/')
assert URL.startswith('http://127.0.0.1:') and URL.split(':')[-1].isdigit()

def check(browser, case):
    msg = copy.deepcopy(P0['gauge' if case.startswith('gauge') else 'array'])
    if case in ('wrong-room','gauge-wrong-room'):
        msg['compositions'][0]['stateHash'] = 'incorrect'
    elif case == 'unverified':
        msg['compositions'][0]['validated'] = False
    elif case == 'wrong-keys':
        msg['compositions'][0]['state'] = {'n':{'别的键':'不同的内容'}}
    elif case == 'missing-state':
        del msg['compositions'][0]['state']
    elif case == 'new-wire':
        msg.update(wireNormalization=1, wireFraming=2)
    elif case == 'multi':
        action = '{"type":"submitIntent","value":"确认行动"}'
        msg['content'] = msg['content'].replace(action,action+','+action)
    elif case in ('unknown','gauge-unknown'):
        msg['content'] = msg['content'].replace('确认行动', '未知指令')
    state = dict(genre='social-mystery', phase='life', step=1, character={'姓名':'林叶'},
                 stats=dict(health=62,wealth=24,mood=50,wisdom=34,bond=17),
                 messages=[dict(role='user', content='过石桥。'),msg], decisions=[],
                 dash=dict(items=[],people=[]), chronicle={},chronicleTurns=0,
                 ended=False,tujian=dict(entries={},ladders={}))
    saves = dict(activeId='main',slots=[dict(id='main',name='回读',savedAt='2026-11-23T00:00:00Z',state=state)])
    api = dict(activeId='sim',items=[dict(id='sim',name='本地模拟',url='https://fixture.invalid/v1',
                                         model='sim',enabled=True,key='OFFLINE_TEST_ONLY')])
    ctx = browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block')
    p = ctx.new_page()
    p.set_default_timeout(6000)
    errors, posts = [], []
    p.on('pageerror', lambda e: errors.append(str(e)))
    def route(r):
        q = r.request
        if q.method=='GET' and q.url.startswith(URL+'/'):
            return r.continue_()
        if q.method=='POST' and q.url=='https://fixture.invalid/v1/chat/completions':
            posts.append(q.url)
            return r.fulfill(content_type='text/event-stream',headers={'Access-Control-Allow-Origin':'*'},
                body='data: {"choices":[{"index":0,"delta":{"content":"舟已归岸，渔人系缆。"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
        if q.method!='GET':
            errors.append(q.method)
        return r.abort()
    ctx.route('**/*',route)
    p.add_init_script("if(!sessionStorage.seeded){sessionStorage.seeded='1';"
      +"localStorage.setItem('wanshi.saves.v1',JSON.stringify("+json.dumps(saves)+"));"
      +"localStorage.setItem('wanshi.apis.v1',JSON.stringify("+json.dumps(api)+"));}")
    p.goto(URL+'/')
    p.locator('.composer textarea').first.wait_for()
    button = p.locator('.story-composition button').filter(has_text='挪木箱')
    assert not errors and not posts,(case,errors,posts)
    if case in P0:
        button.wait_for()
        assert button.is_enabled()
        if case=='gauge':
            assert '60 / 100' in p.locator('body').inner_text()
        button.tap()
        p.get_by_text('舟已归岸，渔人系缆。',exact=False).first.wait_for()
        p.locator('.send-btn.is-idle').first.wait_for(state='attached')
        p.reload()
        p.get_by_text('舟已归岸，渔人系缆。',exact=False).first.wait_for()
        assert len(posts)==1 and not errors,(case,posts,errors)
    else:
        p.locator('.send-btn.is-idle').first.wait_for(state='attached')
        assert not button.count() and not posts and not errors,(case,posts,errors)
    ctx.close()
    print('P0 restore:',case,'OK; mock POSTs:',len(posts),flush=True)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),
        args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    for case in ['array','gauge','wrong-room','unverified','unknown','gauge-wrong-room','gauge-unknown','wrong-keys','missing-state','new-wire','multi']:
        check(browser,case)
    browser.close()

