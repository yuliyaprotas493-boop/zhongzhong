import assert from 'node:assert/strict';
import {parseSceneLegend} from '../src/wanshi/genui/primitives/sceneArt.ts';
import {renderScene,fchartPaletteStyle} from '../src/wanshi/genui/primitives/sceneView.ts';
import Scene from '../src/wanshi/genui/primitives/Scene.ts';
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
import {validateCompositionFrame} from '../src/wanshi/genui/renderer/validation.ts';
import {toCanonicalDocument,validateCanonicalDocument} from '../src/wanshi/inpage/canonical.ts';
const all=(v,t)=>!v||typeof v!=='object'?[]:[...(v.type===t?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,t)):[])];
assert.deepEqual(parseSceneLegend(['p0|水位','role-accent|流向|line','p1|边界|dash','current|阈值|ring']),{items:[{color:'p0',label:'水位',mark:'dot'},{color:'role-accent',label:'流向',mark:'line'},{color:'p1',label:'边界',mark:'dash'},{color:'current',label:'阈值',mark:'ring'}],invalid:0});
const bad=['url(x)|x','var(--x)|x','none|x','p1|','p1|x|other','p1|x|dot|extra','constructor|x','p1|'+ '字'.repeat(181)];assert.equal(parseSceneLegend(bad).invalid,8);assert.equal(parseSceneLegend(Array(50).fill('p1|x')).invalid,42);
assert.equal(fchartPaletteStyle('constructor'),undefined);assert.equal(fchartPaletteStyle('__proto__'),undefined);
const legacy={objects:['circle,50,40,10,p0','textc,50,40,4,role-ink,阵心'],readouts:['半径|10|步']};
const p={...legacy,palette:'mineral',annotation:'halo',legend:['p0|范围|ring','role-ink|阵心']};
const t=renderScene(p,{resourcePrefix:'art'}),old=renderScene(legacy,{resourcePrefix:'art'});assert.deepEqual(all(t,'svg'),all(old,'svg'));assert.deepEqual(all(t,'dl'),all(old,'dl'));assert.equal(t.props.style['--j-palette-0'],'#628A80');assert.equal(t.props['data-annotation'],'halo');assert.equal(all(t,'ul').length,1);assert.equal(all(t,'ul')[0].props['aria-label'],'图例');assert.equal(all(t,'li')[0].children[0].props['aria-hidden'],'true');assert.equal(old.props.style,undefined);assert.equal(old.props['data-palette'],undefined);
assert.equal(renderScene({...p,palette:'tonal'}).props['data-palette'],'tonal');assert.equal(renderScene({...p,palette:'tonal'}).props.style,undefined);assert.equal(renderScene({...p,palette:'constructor'}).props['data-palette'],undefined);
assert.ok(Scene.props.legend&&Scene.props.palette&&Scene.props.annotation);assert.equal(all(Scene.setup(p)(),'figure')[0].props['data-palette'],'mineral');
const malformed=renderScene({...legacy,legend:['p0|范围','url(evil)|坏']});assert.ok(JSON.stringify(malformed).includes('1 条图例无法解析'));assert.equal(all(malformed,'li').length,1);
assert.equal(all(renderScene({objects:['circle,50,40,0,p1'],legend:['p1|不显示']}),'li').length,0);
const norm=normalizeCompositionSpec({schema:'wanshi-composition',version:1,state:{},root:{type:'Scene',props:p}});validateCompositionFrame(norm,{mode:'live'});assert.equal(validateCanonicalDocument(toCanonicalDocument(norm)).count,1);assert.deepEqual(norm.root.props.legend,p.legend);assert.equal(norm.root.props.palette,'mineral');assert.equal(norm.root.props.annotation,'halo');
console.log('PASS R6.04: scoped palette, tonal scale, semantic legend, bounded invalid entries, annotation opt-in, legacy geometry and numeric parity, canonical and component integration.');
const {readFileSync}=await import('node:fs');
const fixtures=JSON.parse(readFileSync(new URL('./fixtures/egi-r4/art-composition.json',import.meta.url),'utf8'));
let count=0;
for(const fixture of fixtures){
 const p=normalizeCompositionSpec({schema:'wanshi-composition',version:1,state:{},root:{type:'Scene',props:fixture}});validateCompositionFrame(p,{mode:'live'});assert.equal(validateCanonicalDocument(toCanonicalDocument(p)).count,1);
 const param=fixture.params?.[0];const values=param?[...Array.from({length:Math.round((Number(param.split(':')[2])-Number(param.split(':')[1]))/Number(param.split(':')[3]))+1},(_,i)=>({[param.split('=')[0]]:Number(param.split(':')[1])+i*Number(param.split(':')[3])}))]:[{}];
 for(const vars of values){const t=renderScene(p.root.props,{params:vars,resourcePrefix:'art-test'});assert.equal(t.props['data-invalid-count'],undefined,JSON.stringify(vars));assert.equal(t.props['data-relation-invalid-count'],undefined);assert.equal(all(t,'svg').length,1);assert.ok(all(t,'li').length);count++;}
}
console.log(`PASS ${count} authored art frames with valid canonical geometry and legends.`);
