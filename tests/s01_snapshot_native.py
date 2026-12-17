"""R07 native IndexedDB migration/race/abort lab. Requires Vite and Playwright.
Run only at an isolated test origin. Never open a real player database.
python tests/s01_snapshot_native.py http://127.0.0.1:4192
"""
import asyncio, os, sys
from playwright.async_api import async_playwright

async def main():
    origin=sys.argv[1].rstrip('/')
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
        ctx=await browser.new_context()
        lab=origin+'/__s01_snapshot_native'
        await ctx.route(lab,lambda r:r.fulfill(status=200,content_type='text/html',body='<!doctype html><title>R07 isolated lab</title>'))
        a=await ctx.new_page(); await a.goto(lab,timeout=15000)
        raw=await a.evaluate('''async()=>{
          const old=await new Promise((resolve,reject)=>{const r=indexedDB.open('wanshi',3);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
          const raw=JSON.stringify({slots:[{id:'s1',state:{messages:Array.from({length:3001},(_,i)=>({role:'assistant',content:'旧文'+i}))}}],activeId:'s1'});
          await new Promise((resolve,reject)=>{const t=old.transaction('kv','readwrite');t.oncomplete=resolve;t.onabort=()=>reject(t.error);t.objectStore('kv').put(raw,'saves');t.objectStore('kv').put('untouched','mind-cold:fixture:1')});old.close();return raw;
        }''')
        await a.evaluate("async()=>{window.db=await import('/src/wanshi/core/saveIdb.ts')}")
        assert await a.evaluate('()=>db.readSavesJson()')==raw
        b=await ctx.new_page(); await b.goto(lab,timeout=15000);await b.evaluate("async()=>{window.db=await import('/src/wanshi/core/saveIdb.ts')}")
        assert await b.evaluate('()=>db.readSavesJson()')==raw
        race='''async({raw,label})=>{const next=JSON.parse(raw);next.slots[0].state.messages.at(-1).content=label;return db.compareAndSwapSavesJson(raw,JSON.stringify(next))}'''
        results=await asyncio.gather(a.evaluate(race,{'raw':raw,'label':'A'}),b.evaluate(race,{'raw':raw,'label':'B'}));assert sorted(results)==[False,True],results
        head=await a.evaluate('()=>db.readSavesJson()');assert await b.evaluate('()=>db.readSavesJson()')==head
        assert await a.evaluate("async()=>{const root=await db.readKv('saves');return root.format==='slot-message-pages-v1' && (await db.readKv('mind-cold:fixture:1'))==='untouched'}")
        assert await a.evaluate('''async()=>await new Promise(resolve=>{const r=indexedDB.open('wanshi',3);r.onerror=()=>resolve(r.error.name==='VersionError');r.onsuccess=()=>{r.result.close();resolve(false)}})''')
        assert await a.evaluate('''async()=>await new Promise(resolve=>{const r=indexedDB.open('wanshi',4);r.onerror=()=>resolve(r.error.name==='VersionError');r.onsuccess=()=>{r.result.close();resolve(false)}})''')
        assert await b.evaluate('''async head=>{const next=JSON.parse(head);next.slots[0].state.messages.length=1;try{await db.runV2Transaction(['kv','tx'],'readwrite',async tx=>{if(!await db.compareAndSwapSavesJsonInTx(tx,head,JSON.stringify(next)))throw Error('unexpected CAS');await tx.put('tx',{batchId:'abort-probe'});throw Error('explicit abort')});return false}catch(e){return String(e).includes('explicit abort')}}''',head)
        assert await a.evaluate('()=>db.readSavesJson()')==head
        assert await a.evaluate("async()=>{let v;await db.runV2Transaction(['tx'],'readonly',async tx=>{v=await tx.get('tx','abort-probe')});return v===undefined}")
        assert await a.evaluate('()=>db.readVerifiedSavesJson()')==head
        assert await b.evaluate('()=>db.readVerifiedSavesJson()')==head
        page_race='''async({head,label})=>{const next=JSON.parse(head);next.slots[0].state.messages.at(-1).content=label;return db.compareAndSwapMessagePage(head,JSON.stringify(next),'s1',3000)}'''
        results=await asyncio.gather(a.evaluate(page_race,{'head':head,'label':'page-A'}),b.evaluate(page_race,{'head':head,'label':'page-B'}));assert sorted(results)==[False,True],results
        head=await a.evaluate('()=>db.readSavesJson()')
        # Actual cross-tab A->B->A logical ABA after a joint commit. A must
        # retain the committed generation, not fall back to logical CAS.
        assert await a.evaluate('()=>db.readVerifiedSavesJson()')==head
        joint=await a.evaluate("""async head=>{const next=JSON.parse(head);next.slots[0].state.messages.at(-1).content='joint';const json=JSON.stringify(next);await db.runV2Transaction(['kv','tx'],'readwrite',async tx=>{if(!await db.compareAndSwapSavesJsonInTx(tx,head,json))throw Error('joint CAS');await tx.put('tx',{batchId:'joint-proof'})});return json}""",head)
        assert await b.evaluate('()=>db.readVerifiedSavesJson()')==joint
        assert await b.evaluate("""async joint=>{const next=JSON.parse(joint);next.slots[0].state.messages.at(-1).content='peer-change';const json=JSON.stringify(next);return await db.compareAndSwapSavesJson(joint,json) && await db.compareAndSwapSavesJson(json,joint)}""",joint)
        assert not await a.evaluate(race,{'raw':joint,'label':'stale-after-joint'})
        assert await a.evaluate('()=>db.readSavesJson()')==joint
        assert await a.evaluate("""async()=>{try{await db.runV2Transaction(['kv','tx'],'readwrite',async tx=>{await tx.put('tx',{batchId:'forbidden'});await tx.put('kv','bad','saves')});return false}catch(e){return String(e).includes('reserved snapshot key')}}""")
        assert await a.evaluate("async()=>{let v;await db.runV2Transaction(['tx'],'readonly',async tx=>{v=await tx.get('tx','forbidden')});return v===undefined}")
        head=joint
        await a.close(); await b.close(); c=await ctx.new_page();await c.goto(lab,timeout=15000);await c.evaluate("async()=>{window.db=await import('/src/wanshi/core/saveIdb.ts')}");assert await c.evaluate('()=>db.readSavesJson()')==head
        print('PASS native v3-to-v5 migration, dual-tab full and page CAS winners, old-version fence, abort, post-joint ABA and reserved key guard, reload')
        await browser.close()
if __name__=='__main__':asyncio.run(main())
