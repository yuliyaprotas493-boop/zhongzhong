"""Real Vue/Vite + native IDB. Isolated, no player data, no external API."""
import asyncio,sys,os
from playwright.async_api import async_playwright

async def main():
    origin=sys.argv[1].rstrip('/')
    async with async_playwright() as pw:
        b=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
        ctx=await b.new_context()
        lab=origin+'/__r11_last_slot'
        await ctx.route(lab,lambda r:r.fulfill(status=200,content_type='text/html',body='<!doctype html><title>Last slot lab</title>'))
        async def page():
            p=await ctx.new_page();await p.goto(lab)
            await p.evaluate('''async()=>{window.s=await import('/src/wanshi/core/storage.ts');window.t=await import('/src/wanshi/types.ts');window.events=await import('/src/wanshi/core/eventLog.ts');window.db=await import('/src/wanshi/core/saveIdb.ts');await s.bootSaves();}''')
            return p
        a=await page()
        assert await a.evaluate('''async()=>{const initial=t.newGameState();initial.phase='life';if(!await s.saveStateConfirmed(initial))return false;const next=structuredClone(initial);next.messages.push({role:'assistant',content:'OLD'});const evt=events.appendEvent(next,{kind:'world',summary:'OLD',source:'ai',turn:1,at:100});if(!evt.ok||evt.deduped)return false;return (await s.saveTurnCandidate(s.captureTurnHead(initial),initial,next))==='saved';}''')
        old=await a.evaluate('()=>s.activeSlot().id')
        peer=await page()
        await a.evaluate('''()=>{window.current=s.activeSlot().state;window.head=s.captureTurnHead(current)}''')
        await peer.evaluate('''()=>{window.current=s.activeSlot().state;window.head=s.captureTurnHead(current)}''')
        clear='''()=>s.replaceWorldConfirmed(head,current,null,()=>true)'''
        results=await asyncio.gather(a.evaluate(clear),peer.evaluate(clear));assert sorted(results)==['conflict','saved'],results
        winner=a if results[0]=='saved' else peer
        fresh=await winner.evaluate('()=>s.activeSlot().id');assert fresh!=old
        await a.close();await peer.close();c=await page()
        assert await c.evaluate('fresh=>s.activeSlot().id===fresh&&s.activeSlot().state===null&&s.getSaves().slots.length===1',fresh)
        history=await c.evaluate('old=>db.readHistoryState({storeId:"wanshi",slotId:old,branchId:"main"})',old)
        assert history['ok'] and history['hot']['events'][0]['fact']['summary']=='OLD'
        print('PASS native last-slot cross-tab winner, fresh identity, empty reload, old history retained')
        await b.close()
if __name__=='__main__':asyncio.run(main())
