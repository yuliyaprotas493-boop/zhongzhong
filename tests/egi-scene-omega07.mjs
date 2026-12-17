import assert from 'node:assert/strict';
import {createScenePlayback,SCENE_PLAYBACK_LIMIT} from '../src/wanshi/genui/primitives/scenePlayback.ts';
import Scene from '../src/wanshi/genui/primitives/Scene.ts';
function fixture(){
 let t=0, hidden=false, next=0, listener, observer;
 const frames=new Map(), targets=new Set();let listens=0,closes=0,requests=0;
 const host={now:()=>t,request:fn=>{requests++;frames.set(++next,fn);return next;},cancel:id=>frames.delete(id),hidden:()=>hidden,
  listen:fn=>{listens++;listener=fn;return ()=>{listener=undefined;};},
  observe:fn=>{observer=fn;return {add:el=>targets.add(el),remove:el=>targets.delete(el),close:()=>{closes++;targets.clear();observer=undefined;}};}};
 return {host,frames,targets,stats:()=>({listens,closes,requests}),get observer(){return observer;},get listener(){return listener;},
  hide:()=>{hidden=true;listener?.();},show:()=>{hidden=false;},
  frame:(dt=16)=>{t+=dt;assert.equal(frames.size,1);const [id,fn]=frames.entries().next().value;frames.delete(id);fn(t);},advance:dt=>{t+=dt;},now:()=>t};
}
const env=fixture(),pool=createScenePlayback(env.host),calls=Array(SCENE_PLAYBACK_LIMIT).fill(0),paused=[];
const nodes=calls.map(()=>({isConnected:true}));
const stops=nodes.map((el,i)=>pool.start(el,()=>{calls[i]++;return true;},()=>paused.push(i)));
assert.ok(stops.every(Boolean));assert.equal(env.frames.size,1);assert.equal(env.targets.size,32);assert.equal(pool.start(null,()=>true,()=>{}),undefined);
assert.equal(pool.start(nodes[0],()=>true,()=>{}),undefined);
for(let i=0;i<8;i++)env.frame();
assert.deepEqual(calls,Array(32).fill(1),'32 clients share one frame source, fair four per frame');
assert.equal(env.stats().requests,9);
const staleObserver=env.observer, staleFrame=env.frames.values().next().value;
env.hide();assert.equal(paused.length,32);assert.equal(env.frames.size,0);assert.equal(env.targets.size,0);assert.equal(env.listener,undefined);assert.equal(env.observer,undefined);
assert.equal(pool.start(null,()=>true,()=>{}),undefined);
env.show();env.advance(100);let count=0;let p=0;const restart=pool.start(nodes[0],()=>{count++;return true;},()=>p++);
staleObserver(nodes[0],env.now());staleFrame(env.now());assert.equal(count,0);assert.equal(p,0);assert.equal(env.frames.size,1);
env.observer(nodes[0],env.now()-1);assert.equal(p,0,'old observation must not pause new playback');
env.frame();assert.equal(count,1);env.observer(nodes[0],env.now());assert.equal(p,1);assert.equal(env.frames.size,0);restart();stops.forEach(stop=>stop());
// Faults, detached nodes and completion are isolated; explicit cancellation is silent.
let completed=0;let running=0;
pool.start(null,()=>{throw Error('injected');},()=>{completed++;throw Error('injected pause');});
const detached={isConnected:true};pool.start(detached,()=>{throw Error('detached node must not sample');},()=>completed++);detached.isConnected=false;
pool.start(null,()=>false,()=>completed++);const keep=pool.start(null,()=>{running++;return true;},()=>completed++);
env.frame();assert.equal(completed,3);assert.equal(running,1);keep();assert.equal(completed,3);assert.equal(env.frames.size,0);
// Re-entrant cancellation must not dispatch one surviving client twice in the same frame.
let once=0, victim;
const survivor=pool.start(null,()=>{once++;victim();return true;},()=>{});
victim=pool.start(null,()=>{throw Error('cancelled client');},()=>{});
env.frame();assert.equal(once,1);survivor();assert.equal(env.frames.size,0);
// The time budget is soft: no interruption mid-sample; remaining players rotate fairly.
const seen=[];const slow=Array.from({length:8},(_,i)=>pool.start(null,()=>{seen.push(i);env.advance(5);return true;},()=>{}));
for(let i=0;i<8;i++)env.frame();assert.deepEqual(seen,[0,1,2,3,4,5,6,7]);slow.forEach(stop=>stop());
// Production component event wiring with fake DOM/frame host and mock Vue.
const dom=fixture();globalThis.requestAnimationFrame=dom.host.request;globalThis.cancelAnimationFrame=dom.host.cancel;
const realPerf=globalThis.performance;Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:dom.now}});
let io,unobserved=0;globalThis.IntersectionObserver=class{constructor(cb){io=cb;}observe(){}unobserve(){unobserved++;}disconnect(){}};
let visibility;globalThis.document={hidden:false,addEventListener:(name,fn)=>{assert.equal(name,'visibilitychange');visibility=fn;},removeEventListener:()=>{visibility=undefined;}};
globalThis.__egiTestUnmountHooks=[];
const props={objects:['circle,add(10;mul(50;$scene_progress)),40,4,p1'],tracks:['clock=on','duration=4']};
const a=Scene.setup(props),b=Scene.setup(props);const aNode={isConnected:true},bNode={isConnected:true};a().props.ref.value=aNode;b().props.ref.value=bNode;
const all=(v,t)=>!v||typeof v!=='object'?[]:[...(v.type===t?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,t)):[])];
const button=(draw,label)=>all(draw(),'button').find(v=>v.children===label);
const time=draw=>all(draw(),'input').find(v=>v.props['aria-label']==='时间').props.value;
button(a,'播放').props.onClick();button(b,'播放').props.onClick();assert.equal(dom.frames.size,1);dom.frame(40);assert.equal(time(a),.04);assert.equal(time(b),.04);
io([{target:aNode,time:dom.now(),isIntersecting:false}]);assert.ok(button(a,'播放'));dom.frame(40);assert.equal(time(a),.04);assert.equal(time(b),.08);
button(a,'播放').props.onClick();dom.frame(40);assert.equal(time(a),.08);assert.equal(time(b),.12);
document.hidden=true;visibility();assert.equal(dom.frames.size,0);assert.ok(button(a,'播放'));assert.ok(button(b,'播放'));assert.equal(visibility,undefined);
dom.advance(10000);document.hidden=false;button(a,'播放').props.onClick();dom.frame(40);assert.ok(Math.abs(time(a)-.12)<1e-9,'resume retains displayed time, no hidden-time jump');
for(const hook of globalThis.__egiTestUnmountHooks)hook();assert.equal(dom.frames.size,0);assert.equal(visibility,undefined);assert.ok(unobserved>=4);
Object.defineProperty(globalThis,'performance',{configurable:true,value:realPerf});delete globalThis.document;delete globalThis.IntersectionObserver;delete globalThis.__egiTestUnmountHooks;delete globalThis.requestAnimationFrame;delete globalThis.cancelAnimationFrame;
console.log('PASS Omega07: 32 concurrent clients, shared RAF, fair dispatch and soft time budget, hidden/offscreen pause, stale frame/observer isolation, detached/faulty clients, actual Scene event wiring and cleanup (mock Vue/DOM).');
