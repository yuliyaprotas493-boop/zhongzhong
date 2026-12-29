import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope } from 'vue'
import { JSDOM } from 'jsdom'
import { captureAnchor, measureAnchor } from '../src/wanshi/viewport/anchoring'
import { shouldTreatKeyAsFeedScroll } from '../src/wanshi/viewport/scrollIntent'
import {
  ReadingOwner, adjacentLeaf, leafAt, readingMetrics, reflowAtEnd, savedIndex, turnSpace,
  type Leaf, type StoryEntry
} from '../src/wanshi/viewport/readingFlow'
import { keyboardInset } from '../src/wanshi/shell/viewportInsets'
import { canSubmit, writingPhase } from '../src/wanshi/shell/writingPhase'
import { useBookNavigation } from '../src/wanshi/shell/useBookNavigation'

function turns(count: number): StoryEntry[] {
  return Array.from({length: count},(_,i) => i%2
    ? {id:100+i,assistantIndex:2*i+1}
    : {id:100+i,userIndex:2*i+1,userText:String(i)})
}

test('a pending restore, send or jump never overrides a newer reading gesture', () => {
  const owner = new ReadingOwner()
  for (const action of ['latest','send','resume','earlier','later','source'] as const) {
    const stale = owner.request(action)
    owner.interrupt()
    assert.equal(owner.consume(stale),false)
    assert.equal(owner.pending,false)
  }
  const restore = owner.request('resume')
  const result = owner.request('source')
  assert.equal(owner.consume(restore),false)
  assert.equal(owner.consume(result),true)
  assert.equal(owner.consume(result),false)
})

test('an insert gets one reveal; late messages cannot move a reader', () => {
  const owner = new ReadingOwner()
  owner.pin(713.6)
  assert.ok(owner.follows(714))
  assert.ok(!owner.follows(700))
  const insert = owner.claim()
  assert.ok(!owner.follows(713.6))
  const replacement = owner.claim()
  assert.ok(!insert())
  assert.ok(replacement())
  assert.ok(!replacement())
  const delayed = owner.claim()
  owner.interrupt()
  assert.ok(!delayed())
  const stale = owner.claim()
  const load = owner.request('resume')
  assert.ok(!stale())
  assert.ok(owner.consume(load))
})

test('28 complete scenes stay in one continuous unestimated document', () => {
  const groups = turns(56)
  for (const i of [0,17,28,54,55]) assert.deepEqual(leafAt(groups,i),{start:0})
  for (let top=0;top<=22516;top+=4) {
    assert.deepEqual(readingMetrics(top,554,23070,{start:0},56),
      {atEnd:top>=22515,showJump:22516-top>48})
  }
  assert.deepEqual(readingMetrics(-15,800,400,{start:0},0),{atEnd:true,showJump:false})
  assert.deepEqual(readingMetrics(400,800,1200,{start:0,end:96},140),{atEnd:false,showJump:true})
  assert.equal(readingMetrics(1251,500,1740,{start:0},5).atEnd,true)
})

test('long histories have no skipped turns in either direction and never split a pair', () => {
  for (const count of [97,98,151,192,193,275,2001]) {
    const groups = turns(count)
    const every = new Set<number>()
    let leaf: Leaf = leafAt(groups)
    for (;;) {
      assert.equal(leaf.start%2,0)
      const end = leaf.end ?? count
      assert.ok(end - leaf.start <= 97)
      for (let i=leaf.start;i<end;i++) every.add(i)
      if (leaf.start===0) break
      const prior = adjacentLeaf(groups,leaf,false)
      assert.ok(prior.start < leaf.start && (prior.end ?? count) > leaf.start)
      leaf = prior
    }
    assert.equal(every.size,count)
    every.clear()
    for (;;) {
      for (let i=leaf.start;i<(leaf.end ?? count);i++) every.add(i)
      if (!leaf.end) break
      const next = adjacentLeaf(groups,leaf,true)
      assert.ok(next.start > leaf.start && next.start < leaf.end)
      leaf = next
    }
    assert.equal(every.size,count)
    for (let i=0;i<count;i++) {
      const page = leafAt(groups,i)
      assert.ok(page.start<=i && i<(page.end ?? count))
    }
  }
})

test('saved positions prefer stable indices; legacy IDs and absent entries are safe', () => {
  const groups = turns(56)
  assert.equal(savedIndex(groups,{id:'112',groupIndex:28,v:3}),28)
  assert.equal(savedIndex(groups,{id:'112',v:2}),12)
  assert.equal(savedIndex(groups,{id:'5'}),2)
  assert.equal(savedIndex(groups,{id:'unknown',groupIndex:-1}),-1)
})

test('a narrow / wide / narrow reflow preserves the end, not an obsolete pixel offset', () => {
  // The browser clamps before resize observers see the wider layout.
  assert.ok(reflowAtEnd(29860,22538.4,22539))
  assert.ok(reflowAtEnd(22538.4,22538.4,29861))
  assert.ok(reflowAtEnd(20,0,-25))
  assert.ok(reflowAtEnd(0,0,60))
  // A wheel gesture can precede scrollend. Never claim an old end then.
  assert.ok(!reflowAtEnd(29860,29790,31728))
  assert.ok(!reflowAtEnd(29860,22300,22539))
  assert.ok(!reflowAtEnd(undefined,0,30000))
})

test('streamed prose consumes reserved space without changing the turn origin', () => {
  const viewport = 554
  for (let text=0;text<=900;text++) {
    const rest = turnSpace(viewport,text)
    assert.equal(rest + text,Math.max(viewport-24,text))
    assert.ok(rest>=0)
  }
})

test('viewport insets distinguish typing, zoom and browser chrome', () => {
  const keyboard = {height:476,offsetTop:30,scale:1}
  assert.equal(keyboardInset(keyboard,844,true),338)
  assert.equal(keyboardInset(keyboard,476,true),0)
  assert.equal(keyboardInset(keyboard,844,false),0)
  assert.equal(keyboardInset({...keyboard,scale:1.3},844,true),0)
  assert.equal(keyboardInset({height:784,offsetTop:0,scale:1},844,true),0)
})

test('only a ready writer exposes submit; saving wins races with pause/stop', () => {
  const ready = { transport:'idle',preparing:false,saving:false,pending:false } as const
  assert.equal(writingPhase(ready),'idle')
  assert.equal(writingPhase({...ready,pending:true}),'settling')
  assert.equal(writingPhase({...ready,pending:true,preparing:true}),'preparing')
  assert.equal(writingPhase({...ready,saving:true,transport:'paused'}),'saving')
  for (const phase of ['running','paused','saving','settling','preparing'] as const)
    assert.ok(!canSubmit(phase,'继续',true))
  assert.ok(canSubmit('idle','行动',false))
  assert.ok(canSubmit('idle','',true))
  assert.ok(!canSubmit('idle','  ',false))
})

test('returning to 世界 retains its inner view; another save starts with clean pages', () => {
  const scope = effectScope()
  const book = scope.run(useBookNavigation)!
  book.showWorld('catalog')
  book.selectPage('reader')
  book.selectPage('xiuxian')
  assert.equal(book.activeTab.value,'tujian')
  book.showWorld('notes')
  book.selectPage('more')
  book.selectPage('xiuxian')
  assert.equal(book.worldView.value,'notes')
  book.resetPages()
  assert.deepEqual([...book.visited],['story'])
  assert.equal(book.worldView.value,'now')
  scope.stop()
})

test('typing and activation do not steal navigation; real scroll keys release it', () => {
  for (const tagName of ['INPUT','TEXTAREA','SELECT'])
    assert.ok(!shouldTreatKeyAsFeedScroll({key:'Home',target:{tagName}}))
  assert.ok(!shouldTreatKeyAsFeedScroll({key:' ',target:{tagName:'BUTTON'}}))
  assert.ok(!shouldTreatKeyAsFeedScroll({key:'End',target:{isContentEditable:true}}))
  assert.ok(!shouldTreatKeyAsFeedScroll({key:'ArrowLeft',target:null,altKey:true}))
  assert.ok(shouldTreatKeyAsFeedScroll({key:'PageDown',target:{tagName:'MAIN'}}))
  assert.ok(shouldTreatKeyAsFeedScroll({key:'End',target:null}))
})

test('a bookmark keeps the same glyph after reload, changed wrapping and new inline links', () => {
  // JSDOM has no layout. Supply line boxes only; lookup, ranges, inline text,
  // the numeric bookmark format and recovery all use the production code.
  const {window:w} = new JSDOM('<main><div class="feed-inner"><div class="assistant-group" data-group-id="8" data-group-index="7"><p class="prose-para">甲<b>乙丙</b>丁</p></div></div></main>')
  try {
    const doc = w.document
    const el = doc.querySelector('main')!
    const group = doc.querySelector('.assistant-group')!
    const para = doc.querySelector('p')!
    el.scrollTop = 830
    el.getBoundingClientRect = () => new w.DOMRect(0,58,390,662)
    group.getBoundingClientRect = () => new w.DOMRect(0,-90,390,850)
    para.getBoundingClientRect = () => new w.DOMRect(20,42,350,160)
    doc.elementFromPoint = () => para
    doc.caretPositionFromPoint = () => ({offsetNode:para.querySelector('b')!.firstChild,offset:1})
    let glyphTop = 76
    w.Range.prototype.getBoundingClientRect = function() {
      assert.equal(this.toString(),'丙')
      return new w.DOMRect(34,glyphTop,16,19)
    }
    const live = captureAnchor(el)
    const wire = JSON.stringify(live)
    assert.ok(!wire.includes('丙'))
    const position = JSON.parse(wire)
    assert.equal(position.line.character,2)
    assert.equal(position.line.y,18)
    assert.equal(measureAnchor(el,live)?.target,830)
    para.innerHTML = '<a>甲乙</a>丙丁'
    glyphTop += 86
    assert.equal(measureAnchor(el,position)?.target,916)
    assert.equal(measureAnchor(el,live)?.target,916)
    assert.equal(el.scrollTop,830,'measurement alone may never issue a scroll')
    para.textContent = '短'
    assert.equal(measureAnchor(el,position)?.live,false)
    assert.equal(measureAnchor(el,{...position,line:undefined})?.target,830)
    assert.equal(measureAnchor(el,{...position,id:'lost'}),undefined)
  } finally { w.close() }
})
