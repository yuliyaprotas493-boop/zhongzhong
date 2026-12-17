import assert from 'node:assert/strict';
import { renderScene } from '../src/wanshi/genui/primitives/sceneView.ts';
import { prepareSceneWipe, createSceneWipe } from '../src/wanshi/genui/primitives/sceneWipe.ts';
import { prepareSceneObjects } from '../src/wanshi/genui/primitives/sceneComposition.ts';
const plan=p=>prepareSceneWipe(p,prepareSceneObjects(p.objects));
const flat=n=>!n||typeof n!=='object'?[]:[n,...(Array.isArray(n.children)?n.children.flatMap(flat):[])];
const one=(nodes,c)=>nodes.filter(n=>n.props?.class===c);
const source={params:['cut=40:0:100:1:比例'],framing:'content',wipe:'cut,偏冷,偏暖',
 objects:['group','group,0,0,1,1,0','rect,0,0,100,80,p1','end','end',
   'group','rect,0,0,100,80,p2','end']};
const before=JSON.stringify(source);
let clips=0;
for(const step of [1,2.5,0.4])for(let k=0;k<=Math.round(100/step);k++){
 const n=Number((k*step).toFixed(1));
 const p={...source,params:['cut='+n+':0:100:'+step+':比例']};
 const spec=plan(p);assert.equal(spec.param.value,n);
 const nodes=flat(renderScene(p,{resourcePrefix:'compare'}));
 const left=one(nodes,'g-scene-wipe-left'),right=one(nodes,'g-scene-wipe-right');
 assert.equal(left.length,1);assert.equal(right.length,1);
 const cut=node=>nodes.find(e=>e.type==='clipPath'&&('url(#'+e.props.id+')')===node.props['clip-path'])?.children[0]?.props;
 const a=cut(left[0]),b=cut(right[0]);
 assert.deepEqual([a.x,a.width,a.height,b.x,b.width,b.height],[0,n,80,n,100-n,80]);
 assert.equal(a.width+b.width,100);
 assert.equal(nodes.find(e=>e.type==='svg').props.viewBox,'0 0 100 80');
 assert.equal(one(nodes,'g-scene-wipe-grip').length,0);
 assert.equal(nodes.filter(e=>e.type==='rect'&&e.props?.fill).length,2);
 clips++;
}
const invalid=[
 {wipe:'cut,A,Ａ'}, {wipe:'cut, B , b '}, {wipe:'cut,A,\nB\ta'}, {wipe:'cut, ,b'},
 {wipe:'cut,a,b,c'}, {wipe:'cut,'+'🍵'.repeat(25)+',b'}, {wipe:'cut,a,\u200d'},
 {wipe:'input1,a,b',params:['input1=40:0:100:1']}, {wipe:'scene_time,a,b',params:['scene_time=0:0:100:1']},
 {params:['cut=40:0:100:1','cut=40:0:100:1']},{params:['cut=104:0:100:1']},
 {params:['cut=11:0:100:5']},{params:['cut=40:0:100:6']},{params:['cut=44:0:99:1']},
 {params:['cut=40:0:100:1','y=13:0:80:1'],handles:['cut|y|点']},
 {spots:['cut,0,5,7,一','cut,90,90,80,二']},
 {objects:['group','circle,3,3,2,p1','end','group','end']},
 {objects:['group','circle,2,3,1,p4','end','circle,5,6,3,p1']},
 {objects:['group','circle,3,3,2,p1','end','group','circle,8,8,3,p2']},
];
for(const extra of invalid){
 const p={...source,...extra};
 assert.equal(plan(p),undefined,JSON.stringify(extra));
 assert.equal(one(flat(renderScene(p)),'g-scene-wipe-left').length,0);
}
assert.ok(plan({...source,wipe:'cut,'+'🍵'.repeat(24)+',ʘ'}));
for(const bad of ['circle,10,10,3,none','circle,300,300,2,p0','mangled,0,1,p1']){
 const p={...source,objects:['group','rect,0,0,100,80,p2','end','group',bad,'end']};
 const nodes=flat(renderScene(p));
 assert.equal(one(nodes,'g-scene-wipe-left').length,0,bad);
 assert.ok(nodes.some(n=>n.type==='rect'&&n.props?.fill));
}
let armed=true, sent=[];
const spec=plan(source);
const grip=createSceneWipe(()=>armed,(_,value)=>sent.push(value));
const target=()=>({isConnected:true,getScreenCTM:()=>({inverse:()=>({a:0.5,b:0,c:0,d:0.5,e:-5,f:-10})})});
const t=target(),ev=(x,y,id=1,owner=t)=>({button:0,isPrimary:true,pointerId:id,clientX:10+2*x,clientY:20+2*y,currentTarget:owner});
const input=one(flat(grip.draw(spec,40)),'g-scene-wipe-grip')[0].props;
input.onPointerdown(ev(40,38));input.onPointermove(ev(41,47));input.onPointerup(ev(41,55));
assert.deepEqual(sent,[]);
input.onPointerdown(ev(40,40));input.onPointerup(ev(65,43,2));input.onPointerup(ev(68,44,1,target()));
assert.deepEqual(sent,[]);
input.onPointerup(ev(67.4,43));assert.deepEqual(sent,[67]);
input.onPointerdown(ev(40,40));armed=false;input.onPointerup(ev(100,43));assert.deepEqual(sent,[67]);armed=true;
input.onPointerdown(ev(40,40));input.onPointercancel(ev(40,40));input.onPointerup(ev(55,38));assert.deepEqual(sent,[67]);
input.onPointerdown(ev(40,40));input.onPointerup(ev(-300,43));assert.deepEqual(sent,[67,0]);
input.onPointerdown(ev(40,40));t.isConnected=false;input.onPointerup(ev(100,43));assert.deepEqual(sent,[67,0]);
let endpoints=[];
const probe=createSceneWipe(()=>true,(_,value)=>endpoints.push(value));
for(const [from,gripX,goal] of [[0,4,100],[100,96,0],[100,96,45],[0,4,35],[60,66,100],[40,34,0]]){
 const e=one(flat(probe.draw(spec,from)),'g-scene-wipe-grip')[0].props;
 const node=target();
 e.onPointerdown(ev(gripX,40,2,node));e.onPointerup(ev(goal,40,2,node));
 assert.equal(endpoints.at(-1),goal);
}
assert.equal(JSON.stringify(source),before);
console.log(JSON.stringify({ok:true,clips,invalid:invalid.length,invalidDraw:3,pointerOutput:sent,endpoints,sourceUnchanged:true}));
