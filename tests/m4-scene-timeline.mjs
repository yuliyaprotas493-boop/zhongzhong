// Actual Scene render/sampling and shared browser scheduler with a deterministic mock frame/DOM.
// Native Vue/Chromium and wall-clock integration has its own browser gate.
import assert from 'node:assert/strict';
import Scene from '../src/wanshi/genui/primitives/Scene.ts';
import {parseSceneMotion} from '../src/wanshi/genui/primitives/sceneMath.ts';

const light = {
 label:'变量曲线（假设）',
 objects:['path,M 10 70|Q 50 70 90 20,none,s=p1',
          'circle,add(10;mul(80;$scene_progress)),sub(70;mul(50;$scene_progress;$scene_progress)),3,p2'],
 tracks:['step=.2','duration=1.05','mode=hypothesis','clock=on','cue=0.4|进入第二帧'],
 readouts:['时间|$scene_time|秒','进度|mul(100;$scene_progress)|%','模型量|mul($scene_progress;$scene_progress)'],
};

for(const [declared,step,invalid] of [
 [['step=.01','duration=.2'],.01,0],
 [['step=0.333','duration=1.05'],.333,0],
 [['step=1.05','duration=1.05'],1.05,0],
 [['step=1.051','duration=1.05'],undefined,1],
 [['step=.2','step=.3'],undefined,1],
 [['step=0'],undefined,1],
 [['step=.009'],undefined,1],
 [['step=1e-2'],undefined,1],
 [['step=-.1'],undefined,1],
 [['step=.2','duration=0.2','step=.2'],undefined,1],
]) {
 const m=parseSceneMotion(['clock=on',...declared],[]);
 assert.equal(m.clock,true);
 assert.equal(m.step,step,declared.join(' '));
 assert.equal(m.invalid,invalid,declared.join(' '));
}

let now=0,id=0,hidden=false,reduced=false,observer,legacyVisible=true;
const frames=new Map(), docEvents=new Map(), windowEvents=new Map(), mediaEvents=new Map();
const listen=(events,name,fn)=>events.set(name,fn);
const unlisten=(events,name,fn)=>{if(events.get(name)===fn)events.delete(name);};
const preference={get matches(){return reduced;},addEventListener:listen.bind(null,mediaEvents),removeEventListener:unlisten.bind(null,mediaEvents)};
globalThis.window={matchMedia:()=>preference,innerWidth:800,innerHeight:600,
 addEventListener:listen.bind(null,windowEvents),removeEventListener:unlisten.bind(null,windowEvents)};
globalThis.document={defaultView:window,get hidden(){return hidden;},
 addEventListener:listen.bind(null,docEvents),removeEventListener:unlisten.bind(null,docEvents)};
globalThis.IntersectionObserver=class {constructor(fn){observer=fn;}observe(){}unobserve(){}disconnect(){observer=undefined;}};
globalThis.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};
globalThis.cancelAnimationFrame=i=>frames.delete(i);
globalThis.performance={now:()=>now};
globalThis.fetch=()=>{throw new Error('local timeline must not request');};
globalThis.__egiTestUnmountHooks=[];
const dom=()=>({isConnected:true,blocked:false,shown:true,ownerDocument:document,
 closest(){return this.blocked?this:null;},checkVisibility(){return this.shown;},
 getBoundingClientRect:()=>legacyVisible?{width:300,height:150,left:0,top:0,right:300,bottom:150}:
 {width:300,height:150,left:0,top:900,right:300,bottom:1050}});
const parts=(v,tag)=>!v||typeof v!=='object'?[]:[...(v.type===tag?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(c=>parts(c,tag)):[])];
const read=(f,tag,predicate)=>parts(f(),tag).find(predicate);
const button=(f,name)=>read(f,'button',n=>n.children===name||n.props['aria-label']===name);
const press=(f,name)=>{
 const btn=button(f,name);assert.ok(btn,name);assert.notEqual(btn.props.disabled,true,name);btn.props.onClick();
};
const seek=(f,n)=>read(f,'input',v=>v.props.class==='g-scene-scrub').props.onInput({target:{valueAsNumber:n}});
const time=f=>read(f,'input',v=>v.props.class==='g-scene-scrub').props.value;
const attach = (fixture=light) => {const scene=Scene.setup(fixture); const el=dom();scene().props.ref.value=el;return [scene,el];};
const checkFrame=(scene,t)=>{
 const pct=t/1.05;
 const f=parts(scene(),'figure')[0], circle=parts(f,'circle')[0];
 assert.ok(Math.abs(time(scene)-t)<1e-10, [time(scene),t]);
 assert.ok(Math.abs(Number(f.props['data-time'])-t)<.006);
 assert.ok(Math.abs(Number(circle.props.cx)-(10+80*pct))<.006);
 assert.ok(Math.abs(Number(circle.props.cy)-(70-50*pct*pct))<.006);
 assert.ok(Math.abs(parseFloat(parts(f,'dd')[1].children)-pct*100)<.006);
 assert.ok(Math.abs(parseFloat(parts(f,'dd')[2].children)-pct*pct)<.006);
};
function frameAt(at){now=at;assert.equal(frames.size,1);const [key,callback]=frames.entries().next().value;frames.delete(key);callback(at);}
function stopped(scene,t){
 assert.equal(frames.size,0);
 assert.equal(time(scene),t);
 assert.ok(button(scene,'播放'));
 assert.equal(mediaEvents.size+docEvents.size+windowEvents.size,0);
}

let [s,el]=attach();
assert.equal(button(s,'上一步').props.disabled,true);
press(s,'下一步');checkFrame(s,.2);
seek(s,.37);checkFrame(s,.37);
const scrub=()=>read(s,'input',v=>v.props.class==='g-scene-scrub');
scrub().props.onKeydown({key:'ArrowRight',preventDefault(){}});
checkFrame(s,.57);
assert.equal(scrub().props['aria-valuetext'],'0.57 秒 / 1.05 秒');
seek(s,1.01);press(s,'下一步');checkFrame(s,1.05);
assert.equal(button(s,'下一步').props.disabled,true);
press(s,'上一步');checkFrame(s,.85);
press(s,'复原');checkFrame(s,0);
for(const hz of [30,60,120]){
 const origin=now;
 press(s,'播放');
 for(let i=1;i<=hz*.6;i++)frameAt(origin+i*1000/hz);
 checkFrame(s,.60);
 press(s,'暂停');stopped(s,.60);
 now+=11500;assert.equal(time(s),.60);
 press(s,'复原');checkFrame(s,0);
}

press(s,'播放');frameAt(now+80);
const held=time(s), stale=frames.values().next().value;
hidden=true;docEvents.get('visibilitychange')();
now+=6500;hidden=false;stale(now);stopped(s,held);
press(s,'播放');frameAt(now+40);checkFrame(s,held+.04);
windowEvents.get('pagehide')();const left=time(s);
now+=9500;stopped(s,left);
press(s,'播放');frameAt(now+40);checkFrame(s,left+.04);
reduced=true;mediaEvents.get('change')();stopped(s,time(s));
const reducedAt=time(s);
press(s,'播放');frameAt(now+40);checkFrame(s,reducedAt);
frameAt(now+70);checkFrame(s,reducedAt+.11);
press(s,'暂停');stopped(s,time(s));
const before=time(s);press(s,'下一步');checkFrame(s,before+.2);
seek(s,.29);checkFrame(s,.29);reduced=false;stopped(s,.29);
press(s,'播放');frameAt(now+40);const seen=time(s);
observer([{target:el,time:now,isIntersecting:false}]);stopped(s,seen);
press(s,'播放');el.blocked=true;frameAt(now+40);stopped(s,seen);
el.blocked=false;press(s,'播放');el.shown=false;frameAt(now+40);stopped(s,seen);
el.shown=true;delete globalThis.IntersectionObserver;
press(s,'播放');legacyVisible=false;frameAt(now+40);stopped(s,seen);
legacyVisible=true;press(s,'播放');const lastFrame=frames.values().next().value;
for(const hook of globalThis.__egiTestUnmountHooks)hook();
lastFrame(now+100000);stopped(s,seen);
const [old]=attach({...light,tracks:['duration=1.05','clock=on','step=0']});
assert.equal(button(old,'下一步'),undefined);assert.ok(button(old,'播放'));assert.ok(button(old,'复原'));
console.log('PASS M4 Scene: real authored geometry/readouts share one coordinate; 30/60/120 Hz test clock, bounded fractional step, no hidden/reduced/exit catch-up, scheduler and listeners released.');

