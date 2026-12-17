import assert from 'node:assert/strict';
import {parseSceneParams} from '../src/wanshi/genui/primitives/sceneMath.ts';
import {scenePoints,sceneSnap,createSceneHandles} from '../src/wanshi/genui/primitives/sceneHandles.ts';
import {SCENE_LIMITS} from '../src/wanshi/genui/schema/scene.ts';
import {createScenePlayback} from '../src/wanshi/genui/primitives/scenePlayback.ts';
const params=parseSceneParams(['x=10:0:99:3','y=9:-2.4:80:0.2','z=10:10:10:1','w=10:0:100:1']);
const pairs=scenePoints(['x|y|甲','x|w|共享','z|w|固定','w|w|重复'],params);
assert.equal(pairs.length,1);
assert.equal(scenePoints(['x|y|','x|y|a|b','m|t|unknown','x | y | legal'],params).length,1);
assert.equal(scenePoints(['m|t|none','a|b|c','y|y|d','x|z|e','x|y|over'],params).length,0);
assert.equal(SCENE_LIMITS.handles,4);
assert.equal(sceneSnap(params[0],1000),99);
assert.equal(sceneSnap({...params[0],max:100},100),99);
assert.equal(sceneSnap(params[1],-2.3),-2.2);
assert.equal(sceneSnap(params[1],-2.71),-2.4);
assert.equal(sceneSnap(params[1],3.37),3.4);
let values={x:9,y:9,z:10,w:10};const changes=[];
const controls=createSceneHandles(()=>values,v=>{values=v;changes.push(v)});
const events=controls.draw(pairs,[0,0,100,80])[0].props;
let token,frames=0,captured=false,hidden=false;
const event={isPrimary:true,pointerId:9,button:0,clientX:100,clientY:60,preventDefault(){},stopPropagation(){},
 currentTarget:{focus(){},closest(){return hidden},isConnected:true,
  ownerSVGElement:{getScreenCTM:()=>({inverse:()=>({a:.5,b:0,c:0,d:.5})})},
  setPointerCapture(){captured=true},hasPointerCapture(){return captured},releasePointerCapture(){captured=false}}};
try{
 globalThis.requestAnimationFrame=fn=>{token=fn;return ++frames};globalThis.cancelAnimationFrame=()=>{token=null};
 events.onPointerdown(event);
 for(let i=1;i<=70;i++) events.onPointermove({...event,clientX:100+i,clientY:60+i});
 assert.equal(frames,1);assert.equal(changes.length,0);
 token(16);assert.deepEqual(values,{x:45,y:44,z:10,w:10});assert.equal(changes.length,1);
 events.onPointercancel(event);assert.equal(captured,false);assert.equal(values.x,9);
 events.onPointerdown(event);events.onPointermove({...event,clientX:140,clientY:145});
 hidden=true;token(32);assert.equal(captured,false);assert.equal(values.x,9);
 hidden=false;events.onPointerdown(event);events.onPointerup({...event,clientX:142,clientY:74});
 assert.deepEqual(values,{x:30,y:16,z:10,w:10});assert.equal(captured,false);
 events.onKeydown({...event,key:'ArrowUp'});assert.equal(values.y,15.8);
 events.onKeydown({...event,key:'ArrowLeft',shiftKey:true});assert.equal(values.x,0);
 controls.release();
}finally{delete globalThis.requestAnimationFrame;delete globalThis.cancelAnimationFrame}
for(const hz of [30,60,120]){
 let time=0,tick,observe,pause=0,hidden=false,last=-1;
 const pool=createScenePlayback({now:()=>time,request(fn){tick=fn;return 1},cancel(){tick=null},hidden:()=>hidden,
  listen(){return ()=>{}},observe(fn){observe=fn;return {add(){},remove(){},close(){}}}});
 const target={isConnected:true};
 const start=time;
 pool.start(target,now=>{last=(now-start)/1000;return true},()=>pause++);
 for(let i=1;i<=hz;i++){time=i*1000/hz;tick(time);}
 assert.equal(last,1);assert.equal(pause,0);
 observe(target,time);assert.equal(pause,1);assert.equal(tick,null);
 pool.start(target,()=>true,()=>pause++);hidden=true;const frame=tick;tick=null;frame(time+50);assert.equal(pause,2);
 assert.equal(tick,null);assert.equal(pool.start(target,()=>true,()=>pause++),undefined);
}
console.log('PASS: local coordinates and grid, malformed pairs, one update per frame, cancellation, hidden, keys, 30/60/120 Hz clock dispatch and offscreen pause. No device FPS claim.');
