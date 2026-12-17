// Optional standalone visual fixture (VNode + production CSS, not a Vue app).
// NODE_NO_WARNINGS=1 node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/egi-scene-r603-visual.mjs /tmp/scene-art.html
import {readFileSync,writeFileSync} from 'node:fs';
import Scene from '../src/wanshi/genui/primitives/Scene.ts';
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function html(v){if(v==null||v===false)return '';if(Array.isArray(v))return v.map(html).join('');if(typeof v!=='object')return esc(v);const attrs=Object.entries(v.props??{}).filter(([k,val])=>!k.startsWith('on')&&k!=='key'&&val!=null&&typeof val!=='function').map(([k,val])=>{if(k==='class'&&Array.isArray(val))val=val.join(' ');else if(k==='style'&&typeof val==='object')val=Object.entries(val).map(([a,b])=>`${a}:${b}`).join(';');else if(typeof val==='object')return '';return ` ${k}="${esc(val)}"`;}).join('');return `<${v.type}${attrs}>${html(v.children)}</${v.type}>`;}
const samples={label:'材质标本',objects:[
 'rect,5,8,24,24,material(matte;p0;0.85;55),round=3','textc,17,38,3,role-ink,雾面',
 'circle,50,20,12,material(ceramic;p0;0.9;55)','textc,50,38,3,role-ink,陶釉',
 'rect,71,8,24,24,material(metal;p1;0.9;55),round=3','textc,83,38,3,role-ink,金属',
 'circle,17,57,9,p1,fo=0.7','rect,5,45,24,24,material(frost;p0;0.9;55),round=3,s=role-muted,w=0.2','textc,17,76,3,role-ink,透叠',
 'circle,50,57,12,material(glow;p1;0.95;0)','circle,50,57,3,p1','textc,50,76,3,role-ink,光晕',
 'ellipse,83,65,12,3,material(shadow;role-ink;0.9;0)','circle,83,55,9,material(ceramic;p1;0.8;55)','textc,83,76,3,role-ink,落影']};
const object=(angle)=>({label:'观象仪 · 光向与表面',params:[`a=${angle}:0:360:15:光向`],objects:[
 'ellipse,50,69,28,6,material(shadow;role-ink;0.95;0)',
 'ellipse,50,40,33,26,none,s=role-muted,w=0.35,rot=18:50:40',
 'ellipse,50,40,35,12,none,s=role-muted,w=0.3,rot=-28:50:40,dash=1:2',
 'circle,50,40,24,material(glow;p0;0.85;0)',
 'circle,50,40,19,material(metal;p1;0.9;$light)',
 'circle,50,40,16,role-surface,s=role-muted,w=0.25',
 'circle,50,40,14,material(ceramic;p0;0.9;$light)',
 'repeat:12:line,add(50;mul(17;cos(mul($i;30)))),add(40;mul(17;sin(mul($i;30)))),add(50;mul(18;cos(mul($i;30)))),add(40;mul(18;sin(mul($i;30)))),role-ink,w=0.28',
 'circle,add(50;mul(30;cos($light))),add(40;mul(22;sin($light))),2.2,material(metal;p1;0.85;$light)',
 'textc,50,77,2.6,role-muted,示意光照 · 非物理模拟'],relations:['let light=mod(add($a;mul($scene_progress;360));360)'],readouts:['光向|$light|°'],tracks:['duration=4','clock=on']});
const theme=`body{margin:0;padding:20px;box-sizing:border-box;font:15px/1.5 system-ui,sans-serif;--universal-ink:#27352f;--universal-muted:#61716a;--universal-surface:#f7f6f1;--universal-paper:#fffdf7;--universal-line:#d5d9d3;--universal-accent:#47786b;--space-1:4px;--space-2:8px;--space-3:12px;--text-base:15px;--text-sm:13px;--text-md:16px;--text-lg:20px;--radius-md:8px;--radius-pill:999px;--j-palette-0:#5c9486;--j-palette-1:#b99c65;color:var(--universal-ink);background:var(--universal-surface)}section{max-width:520px;margin:auto}h1{font-size:12px;letter-spacing:.08em;font-weight:500;color:var(--universal-muted);margin:0 0 12px}body.dark{--universal-ink:#e1e8e1;--universal-muted:#b5c2b8;--universal-surface:#202825;--universal-paper:#28332d;--universal-line:#505c55;--universal-accent:#8cbbab;--j-palette-0:#87b3a6;--j-palette-1:#c2aa78}button{font:inherit}section+section{margin-top:16px}`;
const css=readFileSync(new URL('../src/wanshi/genui/primitives/primitives.css',import.meta.url),'utf8');
const component=p=>html(Scene.setup(p)());
writeFileSync(process.argv[2]??'/tmp/egi-scene-r603.html',`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${theme}\n${css}</style><section id="samples"><h1>EGI / PAINT STUDIES</h1>${component(samples)}</section><section id="a">${component(object(45))}</section><section id="b">${component(object(225))}</section></html>`);
