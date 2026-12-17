// The real-browser suite establishes native trusted events. Here, synthetic
// event-shaped records exercise races after a pointer has left the screen.
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createPanelSwipe} from '../src/wanshi/genui/primitives/panelSwipe.ts';

const cases = [];
for (const scenario of ['valid','real-click','disabled','detached','inert','hidden','cover','scroll','drag-away',
 'no-cross','untrusted-start','untrusted-end','second-touch','other-touch','long','cancelled','late','blur',
 'too-far','moved','stale','page-exit','no-release','key','selection','no-swipe','pinched','propagated-veto']) {
  const env = new JSDOM('<article><button aria-pressed="false">再看</button><div class="g-switch-panel"><p>正文</p></div></article>',{pretendToBeVisual:true});
  const page=env.window, doc=page.document;
  const swipe=createPanelSwipe(), writes=[], queue=new Map();
  let time=700, id=0, hit, y=15;
  page.setTimeout=(fn,delay)=>{queue.set(++id,{at:time+delay,fn});return id;};
  page.clearTimeout=n=>queue.delete(n);
  function tick(by) {
    time+=by;
    for(const [n,job] of [...queue]) if(job.at<=time){queue.delete(n);job.fn();}
  }
  const button=doc.querySelector('button'), panel=doc.querySelector('div'), text=doc.querySelector('p');
  const handlers=new Map();
  const on=button.addEventListener.bind(button), off=button.removeEventListener.bind(button);
  button.addEventListener=(k,fn,opts)=>{handlers.set(k,fn);on(k,fn,opts);};
  button.removeEventListener=(k,fn,opts)=>{handlers.delete(k);off(k,fn,opts);};
  const choose=k=>writes.push(k);
  const role=swipe.bindings(0,2,choose);
  doc.elementFromPoint=()=>hit;
  button.getBoundingClientRect=()=>({left:25,right:112,top:y,bottom:y+44,width:87,height:44});
  panel.getBoundingClientRect=()=>({left:10,right:380,top:70,bottom:370,width:370,height:300});
  const e=(currentTarget,x,y,finish=false)=>{const t={identifier:1,clientX:x,clientY:y};
    return {timeStamp:time,target:hit,currentTarget,defaultPrevented:false,touches:finish?[]:[t],
      changedTouches:[t],isTrusted:true};};
  if(scenario!=='no-swipe') {
    hit=text;
    role.onTouchstartPassive(e(panel,240,201));tick(30);
    role.onTouchmovePassive(e(panel,170,201));tick(28);
    role.onTouchendPassive(e(panel,95,201,true));assert.deepEqual(writes,[1]);
    swipe.bindings(1,2,choose);writes.length=0;
  } else swipe.bindings(1,2,choose);
  hit=button;tick(scenario==='late'?999:205);
  const start=e(button,51,32);
  if(scenario==='untrusted-start')start.isTrusted=false;
  if(scenario==='pinched')start.touches.push({...start.touches[0],identifier:2});
  swipe.tabStart(start,0);
  const call=(type,record)=>handlers.get(type)?.(record);
  const fire=(node,key)=>node.dispatchEvent(new page.Event(key,{bubbles:true}));
  if(scenario==='second-touch')fire(text,'touchstart');
  if(scenario==='drag-away')call('touchmove',e(button,88,42));
  if(scenario==='cancelled')fire(button,'touchcancel');
  tick(scenario==='long'?361:31);
  const release=e(button,scenario==='too-far'?75:51,32,true);
  if(scenario==='untrusted-end')release.isTrusted=false;
  if(scenario==='no-cross')release.changedTouches[0].identifier=6;
  if(scenario!=='no-release')call('touchend',release);
  if(scenario==='real-click'){fire(button,'click');choose(0);}
  if(scenario==='disabled')button.disabled=true;
  if(scenario==='detached')button.remove();
  if(scenario==='inert')button.parentElement.setAttribute('inert','');
  if(scenario==='hidden')button.parentElement.hidden=true;
  if(scenario==='cover')hit=text;
  if(scenario==='moved')y+=18;
  if(scenario==='scroll')fire(panel,'scroll');
  if(scenario==='other-touch')fire(button,'touchstart');
  if(scenario==='stale'){swipe.cancel();swipe.bindings(1,2,choose);}
  if(scenario==='blur')fire(page,'blur');
  if(scenario==='key')fire(button,'keydown');
  if(scenario==='page-exit')fire(page,'pagehide');
  if(scenario==='propagated-veto')release.defaultPrevented=true;
  if(scenario==='selection'){const r=doc.createRange();r.selectNodeContents(text);page.getSelection().addRange(r);}
  tick(88);tick(600);
  assert.deepEqual(writes,scenario==='real-click'||scenario==='valid'?[0]:[],scenario);
  assert.equal(handlers.size,0,scenario);
  assert.equal(queue.size,0,scenario);
  cases.push(scenario);env.window.close();
}
console.log(JSON.stringify({passed:cases.length,scenarios:cases,interceptedEvents:0}));
