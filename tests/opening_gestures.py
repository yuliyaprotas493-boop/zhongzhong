"""Extra mobile-width opening gate. Local Chromium CDP & software GPU, not a device benchmark."""
import json
from playwright.sync_api import expect, sync_playwright
from creation_v164 import render, start, visible_form, browser

def verify(br, mode, reduced):
    context, page, calls, leaks, errors = render(br, mode)
    try:
        if reduced:
            page.emulate_media(reduced_motion='reduce')
        page.locator('.shore canvas[data-path]').first.wait_for(timeout=16000)
        page.wait_for_timeout(150)
        path = page.locator('.shore canvas[data-path]').first.get_attribute('data-path')
        touched = page.locator('.look-field').bounding_box()
        x, y = touched['x'] + touched['width']/2, touched['y'] + touched['height']/2
        cdp = context.new_cdp_session(page)
        def touch(action, radius=0):
            cdp.send('Input.dispatchTouchEvent', {
                'type': 'touch'+action,
                'touchPoints': [{'id': i+1, 'x': x+s*radius, 'y': y} for i,s in enumerate((-1,1))] if radius else [],
            })
        touch('Start',22)
        for offset in (35, 62, 95): touch('Move',offset)
        touch('End')
        recenter = page.get_by_role('button',name='视角回正',exact=True)
        expect(recenter).to_be_visible()
        assert abs(page.evaluate('visualViewport.scale') - 1) < .01
        assert page.locator('.rail .enter strong').inner_text() == '种种' and not calls
        recenter.tap()
        expect(recenter).to_have_count(0)
        page.evaluate("""() => {
          window.journey={};
          const trace=window.journey;
          window.addEventListener('zz:first-breath',()=>trace.start=performance.now(),{once:true});
          new MutationObserver(()=>{
            const flag=document.querySelector('[data-seed-flight]')?.dataset.seedFlight;
            if(flag)trace[flag]??=performance.now();
            else if(trace.lift||trace.wind)trace.end??=performance.now();
          }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-seed-flight']});
        }""")
        start(page)
        visible_form(page).wait_for()
        if not reduced:
            page.wait_for_function('!!window.journey.end')
        trace = page.evaluate('window.journey')
        assert 'start' in trace and len(calls)==1 and not leaks and not errors, (trace,leaks,errors)
        if reduced:
            assert 'wind' not in trace and 'page' not in trace, trace
        else:
            assert 'wind' in trace and trace['end']-trace['start']>=815, trace
        print(json.dumps(dict(mode=mode, backend=path, pinchAndReset=True, browserScale=1, reduced=reduced,
              overlayMs=round(trace.get('end',trace['start'])-trace['start']), intercepted=len(calls), external=0)))
    finally:
        context.close()

if __name__ == '__main__':
    with sync_playwright() as pw:
        br=pw.chromium.launch(executable_path=browser, args=['--no-sandbox','--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-features=Vulkan','--use-vulkan=swiftshader'])
        try:
            for mode in ('web','single'):
                for reduced in (False,True):
                    verify(br, mode, reduced)
        finally:
            br.close()
