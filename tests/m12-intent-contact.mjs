// Test the receipt independently of framework event plumbing. Trusted physical
// events and actual request interception are covered by browser-confirm-touch-authority.py.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { intentPress } from '../src/wanshi/genui/primitives/intentPress.ts';
const dom = new JSDOM('<main><button id="local">算</button><button id="a"><span>确认</span></button><button id="b">确认</button></main>');
const win = dom.window, doc = win.document, by = id => doc.getElementById(id);
const local = by('local'), a = by('a'), b = by('b'), receipts = [];
let hit = a, top = 10, timeouts = new Map(), n = 0;
win.setTimeout = f => { timeouts.set(++n,f); return n; };
win.clearTimeout = id => timeouts.delete(id);
doc.elementFromPoint = () => hit;
let action = {type:'submitIntent',value:'甲'}, label = '确认';
for (const el of [a,b]) {
  el.getBoundingClientRect = () => ({top,left:10,width:100,height:44});
  for (const [name,handler] of [['pointerdown','onPointerdown'],['click','onClick']]) {
    el.addEventListener(name,e => intentPress(action,label,()=>receipts.push(el.id))[handler](e));
  }
}
const send = (el,name,props={}) => {
  const e = new win.MouseEvent(name,{bubbles:true,clientX:18,clientY:21,button:0,detail:name==='click'?1:0,...props});
  Object.defineProperties(e,{pointerType:{value:props.pointerType??'touch'},pointerId:{value:props.pointerId??8},isPrimary:{value:props.isPrimary??true},sourceCapabilities:{value:props.sourceCapabilities}});
  el.dispatchEvent(e);
};
const down=(el=a,p)=>send(el,'pointerdown',p), up=(el=a,p)=>send(el,'pointerup',p), click=(el=a,p)=>send(el,'click',p);
const cases=[];
function test(name,expected,fn){
  hit=a; top=10; label='确认'; action={type:'submitIntent',value:'甲'}; receipts.length=0;
  fn();
  assert.deepEqual(receipts, expected, name);
  for(const f of timeouts.values()) f();
  assert.equal(timeouts.size,0);
  cases.push(name);
}
test('stable', ['a'],()=>{down();up();click();click();});
test('keyboard', ['a'],()=>click(a,{pointerType:'',pointerId:-1,detail:0}));
test('voice-or-switch-control', ['a'],()=>click(a,{pointerType:'',pointerId:0,detail:0}));
test('compatibility-mouse-on-touch', ['a'],()=>{down();up();click(a,{pointerType:'',pointerId:0,sourceCapabilities:{firesTouchEvents:true}});});
test('pointer-absent-no-touch-grant', [],()=>click(a,{pointerType:'',detail:0,sourceCapabilities:{firesTouchEvents:true}}));
test('pen', ['a'],()=>{const p={pointerType:'pen'}; down(a,p);up(a,p);click(a,p);});
test('mouse', ['a'],()=>{const p={pointerType:'mouse'}; down(a,p);up(a,p);click(a,p);});
test('hit-child', ['a'],()=>{hit=a.firstElementChild;down(hit);up(hit);click(hit);});
test('retarget-local-to-submit', [],()=>{hit=local;down(local);hit=a;up(local);click();});
test('retarget-two-submit', [],()=>{down();hit=b;up();click(b);});
test('boundary-left', [],()=>{down();hit=b;up();click();});
test('boundary-covered', [],()=>{down();up();hit=local;click();});
test('changed-geometry', [],()=>{down();top+=16;up();click();});
test('changed-after-up', [],()=>{down();up();top+=35;click();});
test('label-changed', [],()=>{down();up();label='乙';click();});
test('approval-changed', [],()=>{down();up();action.value='乙';click();});
test('disabled', [],()=>{down();up();a.disabled=true;click();a.disabled=false;});
test('inert', [],()=>{down();up();a.parentElement.setAttribute('inert','');click();a.parentElement.removeAttribute('inert');});
test('orphan-click', [],()=>click());
test('no-release', [],()=>{down();click();});
test('duplicate-release', [],()=>{down();up();up();click();});
test('wrong-pointer', [],()=>{down();up();click(a,{pointerId:7});});
test('new-press', [],()=>{down();up();down(local);click();});
test('not-primary', [],()=>{down(a,{isPrimary:false});up();click();});
test('second-finger', [],()=>{down();down(a,{pointerId:9,isPrimary:false});up();click();});
test('lost-release', [],()=>{down();up(local);click();});
test('movement', [],()=>{down();send(a,'pointermove',{clientX:34});up();click();});
test('native-cancel', [],()=>{down();send(a,'pointercancel');up();click();});
test('pagehide', [],()=>{down();up();win.dispatchEvent(new win.Event('pagehide'));click();});
test('focus-lost', [],()=>{down();up();win.dispatchEvent(new win.Event('blur'));click();});
test('late-click', [],()=>{down();up();for(const f of timeouts.values()) f();click();});
dom.window.close();
console.log(JSON.stringify({cases,passed:cases.length}));

