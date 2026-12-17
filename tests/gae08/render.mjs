import {pathToFileURL} from 'node:url';import {resolve} from 'node:path';import {scene} from './fixture.mjs';
const {default:Scene}=await import(pathToFileURL(resolve(process.argv[2],'src/wanshi/genui/primitives/Scene.ts')).href);
const draw=Scene.setup(scene);const all=(v,t)=>!v||typeof v!=='object'?[]:[...(v.type===t?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,t)):[])];
const frames=[0,1,2,4].map(t=>{all(draw(),'input').find(x=>x.props.class==='g-scene-scrub').props.onInput({target:{valueAsNumber:t}});return draw()});
console.log(JSON.stringify(frames,(k,v)=>k==='ref'?undefined:v));
