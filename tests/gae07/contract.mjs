import assert from 'node:assert/strict';
import {sceneLiteralTint} from '../../src/wanshi/genui/primitives/scenePaint.ts';
import {renderScene,FCHART_PALETTES,fchartPaletteStyle} from '../../src/wanshi/genui/primitives/sceneView.ts';
import {parseCompositionMessage} from '../../src/wanshi/genui/parser/index.ts';
import {incrementalCompile} from '../../src/wanshi/genui/incrementalCompiler.ts';
import {validateCompositionFrame} from '../../src/wanshi/genui/renderer/validation.ts';
import {egiProtocolFor,egiSlimProtocolFor} from '../../src/wanshi/text/egiProtocol.ts';
import {work} from './fixture.mjs';
const all=(v,t)=>!v||typeof v!=='object'?[]:[...(v.type===t?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,t)):[])];
assert.equal(sceneLiteralTint('#204060',.5),'#90a0b0');assert.equal(sceneLiteralTint('#204060',-.5),'#102030');assert.equal(sceneLiteralTint('#204060',0),'#204060');assert.equal(sceneLiteralTint('#204060',1),'#ffffff');assert.equal(sceneLiteralTint('#204060',-1),'#000000');
for(const t of [undefined,NaN,Infinity,1.1,-1.1])assert.equal(sceneLiteralTint('#204060',t),null);
for(const c of ['role-ink','var(--x)','url(x)','#abc'])assert.equal(sceneLiteralTint(c,.5),null);
for(const name of Object.keys(FCHART_PALETTES)){const s=fchartPaletteStyle(name);assert.equal(Object.keys(s).length,8);assert.equal(new Set(Object.values(s)).size,8);}
const material=renderScene({objects:['circle,30,30,15,material(ceramic;#204060;1;45)','circle,70,30,15,material(ceramic;role-accent;1;45)']});const g=all(material,'radialGradient');assert.equal(g.length,2);assert.equal(new Set(g[0].children.map(s=>s.props['stop-color'])).size,4);assert.ok(g[0].children.every(s=>!s.props.style));assert.ok(g[1].children.some(s=>s.props.style?.['stop-color']?.includes('var(--universal-accent')));
const motion={objects:['circle,50,40,15,material(ceramic;#204060;0.8;mul($scene_progress;180))'],tracks:['duration=4','clock=on']};const start=all(renderScene(motion,{time:0}),'radialGradient')[0],end=all(renderScene(motion,{time:4}),'radialGradient')[0];assert.notEqual(start.props.cx,end.props.cx);assert.deepEqual(start.children,end.children);
const doc=work(),parsed=parseCompositionMessage('```wanshi-ui\n'+JSON.stringify(doc)+'\n```',false);assert.equal(parsed.failed,false,JSON.stringify(parsed.errors));const spec=parsed.parts.find(p=>p.kind==='composition').spec;validateCompositionFrame(spec,{mode:'live'});const stream=incrementalCompile(structuredClone(doc),[],{},{issue:s=>s}).spec;for(const [i,c] of spec.root.children.entries()){if(c.type!=='Scene')continue;assert.deepEqual(stream.root.children[i].props.objects,c.props.objects);const v=renderScene(c.props);assert.equal(v.props['data-invalid-count'],undefined);assert.equal(all(v,'svg').length,1);}
for(const p of [egiProtocolFor('life'),egiProtocolFor('character'),egiSlimProtocolFor()])for(const token of ['palette=tonal','annotation=halo','legend=色|含义','p0..p7','同一含义沿用同色'])assert.ok(p.includes(token),token);assert.ok(egiSlimProtocolFor().length<egiProtocolFor('life').length/2);
console.log('PASS 8 distinct palette slots, literal light/shadow tint, theme pigment remains live, parsing and incremental compile, three supply paths');
