"""Real built UI, clean synthetic save, local intercepted replies. Never contacts a model."""
import json
import mimetypes
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

origin = 'https://fixture.invalid'
api = 'https://model.invalid/v1'
forbidden = ['RAW_FAILURE_FIXTURE_482', 'BogusPanel', 'wanshi-composition', 'wanshi-ui',
             '绝不公开的内容', '不可回传的隐藏内容', '不可见的条件文字', 'submitIntent']
pref = {'activeId': 'fixture', 'items': [dict(id='fixture', name='离线验收', url=api,
        key='fixture-offline-only', model='local', enabled=True)]}
state = dict(genre='xianxia', phase='life', step=1, character={'姓名': '孟秋'}, stats=dict(
    health=60, wealth=30, mood=60, wisdom=40, bond=30), messages=[dict(role='assistant',
    content='雨停了。', protocol=2, wireFraming=2)], decisions=[], dash=dict(items=[], people=[]),
    chronicle={}, chronicleTurns=0, ended=False, tujian=dict(entries={}, ladders={}))
save = dict(activeId='one', slots=[dict(id='one', name='验收', savedAt='2026-12-15T00:00:00Z', state=state)])


def fence(*nodes):
    envelope = dict(schema='wanshi-composition', version=1, root=dict(type='Column', children=list(nodes)))
    return '\n```wanshi-ui\n' + json.dumps(envelope, ensure_ascii=False) + '\n```\n'


def text(content, **extra):
    return dict(type='Text', props=dict(text=content), **extra)


valid = dict(type='Card', children=[text('有效卡片文字')])
bad = dict(type='BogusPanel', props=dict(text='RAW_FAILURE_FIXTURE_482'))
hidden = text('不可见的条件文字', when={'literal': False})
popup = dict(type='Popup', props=dict(title='弹层测试', open=True), children=[text('不可回传的隐藏内容')])
stories = {
    'normal': ('打开当下的界面', '组件回合正文。' + fence(valid, hidden) + fence(bad) + '两边的文字都在。'),
    'meta': ('场外：只说明界面，不推进剧情。', '场外回复。' + fence(valid, hidden, popup) +
             '[密]\n\n绝不公开的内容\n场外文字仍在。'),
}


def check(browser, target, kind, width):
    touch = width < 500
    ctx = browser.new_context(viewport={'width': width, 'height': 844 if touch else 900},
                              is_mobile=touch, has_touch=touch, service_workers='block')
    p = ctx.new_page()
    p.set_default_timeout(8000)
    errors, blocked, requests = [], [], []
    sent, output = stories[kind]
    p.on('pageerror', lambda error: errors.append(str(error)[:220]))
    seed = {'wanshi.saves.v1': json.dumps(save, ensure_ascii=False), 'wanshi.apis.v1': json.dumps(pref)}
    p.add_init_script('''if (!sessionStorage.initial) {
        sessionStorage.initial='1';
        for (const [key,val] of Object.entries(''' + json.dumps(seed) + ''')) localStorage.setItem(key,val);
      }
      window.leaks=[];
      const markers=''' + json.dumps(forbidden) + ''';
      new MutationObserver(() => {
        const copy = document.querySelector('.feed')?.innerText || '';
        for (const marker of markers) if(copy.includes(marker)) window.leaks.push(marker);
      }).observe(document, {childList:true, characterData:true, subtree:true});''')

    def route(r):
        req = r.request
        url = urlsplit(req.url)
        asset = (target.parent / url.path.lstrip('/')).resolve() if url.path != '/' else target
        if req.url.startswith(origin + '/') and asset.is_relative_to(target.parent) and asset.is_file():
            return r.fulfill(path=str(asset), content_type=mimetypes.guess_type(asset.name)[0] or 'application/octet-stream')
        if req.url == api + '/chat/completions' and req.method in ('POST', 'OPTIONS'):
            cors = {'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS',
                    'access-control-allow-headers': '*'}
            if req.method == 'OPTIONS':
                return r.fulfill(status=204, headers=cors)
            requests.append(req.post_data_json)
            if len(requests) > 1:
                blocked.append('extra POST')
                return r.abort()
            frames = [dict(choices=[dict(index=0, delta=dict(content=output[i:i+13]), finish_reason=None)])
                      for i in range(0, len(output), 13)]
            frames.append(dict(choices=[dict(index=0, delta={}, finish_reason='stop')]))
            return r.fulfill(status=200, headers=cors, content_type='text/event-stream',
                             body=''.join('data: '+json.dumps(x, ensure_ascii=False)+'\n\n' for x in frames)+'data: [DONE]\n\n')
        blocked.append(req.method + ' ' + str(url.hostname) + url.path)
        return r.abort()

    ctx.route('**/*', route)
    try:
        p.goto(origin + '/')
        composer = p.locator('.composer textarea').first
        composer.fill(sent)
        composer.press('Enter')
        tail = '两边的文字都在。' if kind == 'normal' else '场外文字仍在。'
        for refresh in (False, True):
            if refresh:
                p.reload()
            p.get_by_text(tail, exact=False).first.wait_for()
            p.wait_for_timeout(170)
            copy = p.locator('.feed:visible').first.inner_text()
            assert '有效卡片文字' in copy, copy[-700:]
            if kind == 'normal':
                assert '组件回合正文。' in copy, copy[-700:]
            else:
                assert '场外回复。' in copy and not p.get_by_role('dialog', name='弹层测试').count(), copy[-700:]
            assert not any(marker in copy for marker in forbidden), copy[-750:]
            assert not p.evaluate('window.leaks'), p.evaluate('window.leaks')
            assert not errors and not blocked and len(requests) == 1, (errors, blocked, len(requests))
        assert requests[0].get('stream') is True
        print(json.dumps(dict(target=target.name, width=width, kind=kind, refresh=True, modelCalls=0,
                              interceptedPosts=len(requests), leakedFrames=0, pageErrors=0)), flush=True)
    except Exception:
        print(p.locator('body').inner_text()[-700:], errors, blocked, len(requests), flush=True)
        raise
    finally:
        ctx.close()


with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN', '/usr/bin/chromium'), args=['--no-sandbox'])
    try:
        for file in sys.argv[1:] or ['dist/index.html', 'Zhongzhong.html']:
            for width in [390, 1440]:
                for scenario in stories:
                    check(br, Path(file).resolve(), scenario, width)
    finally:
        br.close()

