"""Native IDB integration for R02. Start Vite in this source tree first.
Requires Playwright + Chromium; isolated context, never uses player's origin data.
Usage: python tests/s01_turn_native.py http://127.0.0.1:4192
"""
import asyncio, os, sys
from playwright.async_api import async_playwright

async def main():
    origin=sys.argv[1].rstrip('/')
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
        ctx=await browser.new_context()
        lab=origin+'/__s01_turn_native'
        await ctx.route(lab,lambda r:r.fulfill(status=200,content_type='text/html',body='<!doctype html><title>S01 native turn lab</title>'))
        async def page():
            p=await ctx.new_page(); await p.goto(lab,timeout=15000)
            await p.evaluate('''async()=>{
                window.s=await import('/src/wanshi/core/storage.ts');
                window.h=await import('/src/wanshi/core/history/pending.ts');
                window.db=await import('/src/wanshi/core/saveIdb.ts');
                window.events=await import('/src/wanshi/core/eventLog.ts');
                window.types=await import('/src/wanshi/types.ts');
                await s.bootSaves();
                window.prepare=(label, withEvent=true)=>{
                    window.current=s.activeSlot().state;
                    window.head=s.captureTurnHead(current);
                    window.candidate=structuredClone(current);
                    candidate.messages.push({role:'assistant',content:label});
                    // Use the production event writer: an orphan draft is intentionally purged.
                    const at=withEvent?Date.now():Date.parse('2026-12-15T01:00:00Z');
                    if(withEvent) {
                        const event=events.appendEvent(candidate,{kind:'world',summary:label,source:'ai',turn:candidate.messages.length,at});
                        if (!event.ok||event.deduped) throw Error('expected a new event');
                    } else candidate.updatedAt=new Date(at).toISOString();
                    h.recordUnverifiedTimeSpan(candidate,{days:'2',raw:'[时]2',turn:candidate.messages.length,at});
                };
                window.commit=()=>s.saveTurnCandidate(head,current,candidate);
            }''')
            return p
        a=await page()
        assert await a.evaluate('()=>s.saveStateConfirmed(types.newGameState())')
        b=await page()
        await asyncio.gather(a.evaluate("()=>prepare('A')"),b.evaluate("()=>prepare('B')"))
        results=await asyncio.gather(a.evaluate('()=>commit()'),b.evaluate('()=>commit()'))
        assert sorted(results)==['conflict','saved'], results
        winner='A' if results[0]=='saved' else 'B'
        loser=b if winner=='A' else a
        assert await loser.evaluate('()=>!!s.getSaveWriteBlockReason() && !!h.peekPendingHistory(candidate)')
        async def persisted(p):
            return await p.evaluate('''async()=>{
              const json=await db.readSavesJson();const scope={storeId:'wanshi',slotId:s.activeSlot().id,branchId:'main'};
              const history=await db.readHistoryState(scope);let receipts=[];
              await db.runV2Transaction(['tx'],'readonly',async tx=>{receipts=await tx.getAll('tx')});
              return {json,history,receipts};
            }''')
        data=await persisted(a)
        import json
        assert json.loads(data['json'])['slots'][0]['state']['messages'][-1]['content']==winner
        hist=data['history']; assert hist['ok']; assert len(hist['hot']['events'])==1
        assert hist['hot']['events'][0]['fact']['summary']==winner
        assert len(hist['pendingSpans'])==1 and hist['clock']['elapsedTicks'] is None
        assert len(data['receipts'])==1
        await a.close(); await b.close(); reopened=await page()
        assert await persisted(reopened)==data
        # Real native transaction abort after both stores have received writes.
        # Direct port test complements, not replaces, the production turn race.
        assert await reopened.evaluate('''async()=>{
            const before=await db.readSavesJson();
            try {await db.runV2Transaction(['kv','tx'],'readwrite',async tx=>{
                if(!await db.compareAndSwapSavesJsonInTx(tx,before,'aborted'))throw Error('unexpected head');
                await tx.put('tx',{batchId:'abort-probe'});
                throw Error('intentional native abort');
            });return false;} catch(e){return String(e).includes('intentional native abort');}
        }''')
        assert await persisted(reopened)==data
        print('PASS native cross-tab atomic winner, loser fence, reload, and explicit multi-store abort')
        # Two saves can carry exactly the same time checkpoint and receipt key.
        # Identical still-current retries may reuse the receipt. Another body or
        # a later disk head must fence the loser, not claim a successful save.
        same,other,late=await asyncio.gather(page(),page(),page())
        for tab in (reopened,same,late):
            await tab.evaluate("()=>prepare('C',false)")
        await other.evaluate("()=>prepare('D',false)")
        assert await reopened.evaluate('()=>commit()')=='saved'
        current=await persisted(reopened)
        assert len(current['receipts'])==2
        assert await same.evaluate('()=>commit()')=='saved'
        assert await persisted(same)==current
        mismatch=await other.evaluate('()=>commit()')
        assert await persisted(other)==current
        await reopened.evaluate("()=>prepare('E')")
        assert await reopened.evaluate('()=>commit()')=='saved'
        advanced=await persisted(reopened)
        assert len(advanced['receipts'])==3
        assert json.loads(advanced['json'])['slots'][0]['state']['messages'][-1]['content']=='E'
        replay=await late.evaluate('()=>commit()')
        assert await persisted(late)==advanced
        assert [mismatch,replay]==['conflict','conflict'],[mismatch,replay]
        for tab in (other,late):
            assert await tab.evaluate('()=>!!s.getSaveWriteBlockReason() && !!h.peekPendingHistory(candidate)')
        print('PASS native receipt replay: identical current head deduped; different body and stale head fenced')
        await browser.close()
if __name__=='__main__':asyncio.run(main())
