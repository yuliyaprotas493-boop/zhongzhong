// Same camera as the production SVG. Deterministic coordinates and frame
// scheduler; the independent browser matrix covers actual Chrome pointer routing.
import assert from 'node:assert/strict';
import { createSceneLens } from '../src/wanshi/genui/primitives/sceneLens.ts';

const raf=new Map(),captures=new Set(),page=new EventTarget();
let seq=0,started=0,paint=0,reads=0,retired=false;
globalThis.requestAnimationFrame=fn=>{raf.set(++seq,fn);return seq;};
globalThis.cancelAnimationFrame=t=>raf.delete(t);
globalThis.window=page; globalThis.document=new EventTarget();
const box=[-20,15,80,95];
const initial='-20 15 100 80';
const events=new Map();
function node(){
  return {
    viewBox:initial,isConnected:true,closest:()=>retired?{}:null,
    getBoundingClientRect(){reads++;return {width:400,height:320,left:14,right:414,top:19,bottom:339};},
    focus(){},setAttribute(k,v){assert.equal(k,'viewBox');paint++;this.viewBox=v;},
    hasPointerCapture:id=>captures.has(id),setPointerCapture:id=>captures.add(id),releasePointerCapture:id=>captures.delete(id),
  };
}
const lens=createSceneLens(()=>started++);
let svg=node();lens.attributes(box).ref(svg);
const toggle=()=>lens.tools().children[0].props.onClick({currentTarget:{},detail:1});
const fire=(name,id,x,y,t=300,current=svg)=>{
 const key='on'+name[0].toUpperCase()+name.slice(1);
 const handler=lens.attributes(box)[key];
 if(handler)events.set(name,handler);
 let count=0;
 const e={currentTarget:current,type:name,pointerId:id,clientX:x,clientY:y,button:0,timeStamp:t,preventDefault(){},stopPropagation(){count++;}};
 handler?.(e);
 return count;
};
const down=(...args)=>fire('pointerdown',...args),move=(...args)=>fire('pointermove',...args),up=(...args)=>fire('pointerup',...args);
const key=k=>lens.attributes(box).onKeydown({key:k,stopPropagation(){},preventDefault(){}});
const flush=()=>{const f=[...raf.values()];raf.clear(); f.forEach(cb=>cb(700));};
const near=(a,b)=>assert.ok(Math.abs(a-b)<.0002,[a,b].join(' != '));
const values=()=>svg.viewBox.split(' ').map(Number);
const uv=(u,v)=>{const [x,y,w,h]=values();return [x+w*u,y+h*v];};
function cleared(){assert.equal(raf.size,0);assert.equal(captures.size,0);}
function home(){assert.equal(svg.viewBox,initial);cleared();}
assert.equal(down(1,214,179),0);
toggle();assert.equal(started,1);near(values()[2],62.5);
for(const [x,y] of [[13,150],[415,179],[14,18.99],[214,340]]){
  assert.equal(down(1,x,y),0);cleared();
}
// Reference point of an off-centre span is invariant even when the two
// fingers move unequally. Starting/finishing a pinch must not snap.
const [ax,ay]=uv(.55,.6);
down(1,184,211);down(2,284,211);const count=paint,meter=reads;
for(let i=1;i<=40;i++){move(1,184-i,211);move(2,284+i*1.5,211);}
assert.equal(raf.size,1);assert.equal(paint,count);assert.equal(reads,meter);
flush();assert.equal(paint,count+1);
near(values()[2],31.25);const [bx,by]=uv(.575,.6);near(ax,bx);near(ay,by);
up(2,344,211);let before=values();move(1,184,243);up(1,184,243);cleared();
near(values()[0],before[0]-3.125);near(values()[1],before[1]-2.5);
// Keys have exactly the same physical view, min/max and edge limits.
for(let i=0;i<12;i++)key('+');
near(values()[2],25);
for(let i=0;i<40;i++){key('ArrowUp');key('ArrowLeft');}
assert.deepEqual(values(),[-20,15,25,20]);
for(let i=0;i<80;i++){key('ArrowDown');key('ArrowRight');}
assert.deepEqual(values(),[55,75,25,20]);
for(let i=0;i<15;i++)key('-');
home();key('+');down(1,167,151,1000);up(1,167,151,1050);down(2,175,155,1250);up(2,175,155,1290);
home();
// Losing either contact cancels ownership; no phantom line/signal/capture.
for(const [target,type] of [[page,'blur'],[page,'pagehide'],[document,'visibilitychange'],[null,'lostpointercapture'],[null,'pointercancel']]){
  down(3,214,170);down(4,288,245);move(3,180,169);
  if(target)target.dispatchEvent(new Event(type));else fire(type,3,180,169);
  cleared();const view=svg.viewBox;up(3,12,13);flush();assert.equal(svg.viewBox,view);
}
retired=true;assert.equal(down(1,214,179),0);cleared();retired=false;
const old=svg;down(1,100,100);move(1,106,111);
const outlet=lens.attributes(box);outlet.ref(null);cleared();assert.equal(lens.active(),false);
svg=node();lens.attributes(box).ref(svg);toggle();down(1,100,100);
up(1,109,109,700,old);assert.ok(captures.has(1));
move(1,177,109);lens.dispose();home();
toggle();assert.equal(started,2);assert.equal(lens.active(),false);cleared();
console.log('PASS: same SVG + off-centre pinch + handoff + 80 moves/one frame + bounded keys + 5 interrupts + stale host + no active captures');
