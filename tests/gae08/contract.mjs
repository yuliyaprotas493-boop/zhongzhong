import assert from 'node:assert/strict';
import Scene from '../../src/wanshi/genui/primitives/Scene.ts';
import {renderScene} from '../../src/wanshi/genui/primitives/sceneView.ts';
import {scene} from './fixture.mjs';
const all=(v,t)=>!v||typeof v!=='object'?[]:[...(v.type===t?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,t)):[])];
const live={onFit:()=>{},resourcePrefix:'motion-test'};
for(const t of [0,0.5,1,2,4]){
 const f=renderScene(scene,{...live,time:t});assert.equal(f.props['data-invalid-count'],undefined);assert.equal(all(f,'svg').length,1);assert.equal(all(f,'svg')[0].props.viewBox,'0 0 100 80');
 const cues=all(f,'p').filter(x=>x.props.class==='g-scene-cue');assert.equal(cues.length,3);assert.equal(cues.filter(x=>x.props['data-current']==='true').length,1);assert.equal(cues.filter(x=>x.props['aria-hidden']==='true').length,2);
 if(t===0||t===4)assert.equal(all(f,'svg')[0].children.length,0);else assert.ok(all(f,'svg')[0].children.length>0);
}
assert.equal(all(renderScene({objects:['circle,10,10,3,p1,o=0']}),'svg').length,0);
const outside={objects:['circle,add(10;mul(150;$scene_progress)),40,4,p1'],tracks:['clock=on','duration=4']};
const f=renderScene(outside,{...live,time:4});assert.equal(all(f,'svg')[0].props.viewBox,'0 0 100 80');assert.ok(all(f,'button').some(x=>x.children==='显示完整图形'));
const draw=Scene.setup(scene);const scrub=()=>all(draw(),'input').find(x=>x.props.class==='g-scene-scrub');assert.equal(scrub().props.style['--range-fill'],'0%');scrub().props.onInput({target:{valueAsNumber:2}});assert.equal(scrub().props.style['--range-fill'],'50%');assert.equal(scrub().props['aria-valuetext'],'2.0 秒 / 4 秒');
const select=all(draw(),'select')[0];select.props.onChange({target:{value:'1'}});assert.equal(scrub().props.value,1);assert.equal(scrub().props.style['--range-fill'],'25%');
all(draw(),'button').find(x=>x.children==='复原').props.onClick();assert.equal(scrub().props.value,0);
const paramDraw=Scene.setup({objects:['circle,50,40,$r,p1'],params:['r=10:0:20:1:半径']});const param=()=>all(paramDraw(),'input')[0];assert.equal(param().props.style['--range-fill'],'50%');param().props.onInput({target:{valueAsNumber:15}});assert.equal(param().props.style['--range-fill'],'75%');
console.log('PASS stable live viewport, blank endpoints, cue reservation, static recovery, scrub/cue/reset and parameter control styling');
