"""Native IndexedDB module regression. Run against a Vite dev server, not production data.
Baseline: python tests/s01_native_idb.py http://127.0.0.1:4192 --baseline
Candidate: python tests/s01_native_idb.py http://127.0.0.1:4192
Requires Playwright and Chromium. The isolated browser context has no player data.
The lab HTML is synthetic; all database operations use the real source module and Chromium IDB.
"""
import argparse
import os
import asyncio
from playwright.async_api import async_playwright

async def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('origin')
    parser.add_argument('--baseline',action='store_true')
    args=parser.parse_args()
    origin=args.origin.rstrip('/')
    async with async_playwright() as pw:
        chromium=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium')
        b=await pw.chromium.launch(executable_path=chromium,args=['--no-sandbox'])
        c=await b.new_context()
        lab=origin+'/__s01_native_lab'
        await c.route(lab,lambda r:r.fulfill(status=200,content_type='text/html',body='<!doctype html><title>Native IDB lab</title>'))
        async def page():
            p=await c.new_page()
            await p.goto(lab)
            await p.evaluate("async()=>{window.db=await import('/src/wanshi/core/saveIdb.ts')}")
            return p
        a,p=await asyncio.gather(page(),page())
        await a.evaluate("()=>db.writeSavesJson('head')")
        heads=await asyncio.gather(a.evaluate("()=>db.readSavesJson()"),p.evaluate("()=>db.readSavesJson()"))
        assert heads==['head','head']
        if args.baseline:
            writes=await asyncio.gather(a.evaluate("()=>db.writeSavesJsonIfChanged('A')"),p.evaluate("()=>db.writeSavesJsonIfChanged('B')"))
            assert writes==[True,True],writes
            print('BASELINE: both stale writers report success; final head:',await a.evaluate("()=>db.readSavesJson()"))
        else:
            writes=await asyncio.gather(a.evaluate("()=>db.compareAndSwapSavesJson('head','A')"),p.evaluate("()=>db.compareAndSwapSavesJson('head','B')"))
            assert sorted(writes)==[False,True],writes
            winner='A' if writes[0] else 'B'
            assert await a.evaluate("()=>db.readSavesJson()")==winner
            assert not await p.evaluate("()=>db.compareAndSwapSavesJson('head','stale-again')")
            await a.close()
            reopened=await page()
            assert await reopened.evaluate("()=>db.readSavesJson()")==winner
            assert not await reopened.evaluate("()=>db.compareAndSwapSavesJson(null,'invalid-init')")
            # Expected head still exact, no-op must be durable success.
            assert await reopened.evaluate("h=>db.compareAndSwapSavesJson(h,h)",winner)
            print('CANDIDATE: cross-tab race, stale write, reopen, failed init, no-op PASS')
        await b.close()

if __name__=='__main__':asyncio.run(main())
