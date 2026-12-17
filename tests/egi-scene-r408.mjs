import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {solveScene} from '../src/wanshi/genui/primitives/sceneSolve.ts';
import {parseSceneRelations} from '../src/wanshi/genui/primitives/sceneRelations.ts';
import {parseSceneParams} from '../src/wanshi/genui/primitives/sceneMath.ts';
import {renderScene} from '../src/wanshi/genui/primitives/sceneView.ts';
import Scene from '../src/wanshi/genui/primitives/Scene.ts';
import {normalizeCompositionSpec} from '../src/wanshi/genui/normalizeComposition.ts';
import {validateCompositionFrame} from '../src/wanshi/genui/renderer/validation.ts';
import {toCanonicalDocument,validateCanonicalDocument} from '../src/wanshi/inpage/canonical.ts';
const fixture=n=>JSON.parse(readFileSync(new URL(`./fixtures/egi-r4/${n}.json`,import.meta.url)));
const all=(v,tag)=>!v||typeof v!=='object'?[]:[...(v.type===tag?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,tag)):[])];
const inputs=p=>Object.fromEntries(parseSceneParams(p.params).map(x=>[x.name,x.value]));
const request=p=>parseSceneRelations(p.relations,parseSceneParams(p.params).map(x=>x.name)).solves[0];
const run=(p,v=inputs(p))=>solveScene(p,v,0,request(p));
const allocation=fixture('multi-allocation'),workshop=fixture('multi-workshop'),grid=fixture('multi-grid');
// Independent exhaustive oracles, not the production evaluator.
const a=[];for(let b=0;b<=10;b++)for(let t=1;t<=4;t++)if(b*t*5>=60&&20-b*2>=6)a.push(b*2);
const w=[];for(let n=1;n<=6;n++)for(let h=1;h<=8;h++)for(let i=1;i<=3;i++)if(n*h*2>=36&&h+i<=8&&i>=2)w.push(n*(h+i));
const g=[];for(let s=0;s<=5;s++)for(let b=0;b<=5;b++)for(let x=0;x<=5;x++)if(s+b+x>=8&&b<=4)g.push(b+3*x);
for(const [p,oracle] of [[allocation,a],[workshop,w],[grid,g]]){
 const spec=normalizeCompositionSpec({schema:'wanshi-composition',version:1,state:{},root:{type:'Scene',props:p}});validateCompositionFrame(spec,{mode:'live'});assert.equal(validateCanonicalDocument(toCanonicalDocument(spec)).count,1);
 const before=inputs(p),copy=JSON.stringify(before),start=performance.now(),r=run(spec.root.props,before);console.log(p.label,`grid=${r.total} feasible=${r.matched} elapsed=${(performance.now()-start).toFixed(2)}ms`);
 assert.equal(r.kind,'found');assert.equal(r.complete,true);assert.equal(r.ranked,true);assert.equal(r.matched,oracle.length);assert.equal(r.candidates[0].score,Math.min(...oracle));assert.ok(r.candidates.length<=5);assert.equal(JSON.stringify(before),copy);
 for(const c of r.candidates){const v=renderScene(spec.root.props,{params:{...before,...c.values}});assert.equal(v.props['data-invalid-count'],undefined);assert.equal(v.props['data-relation-invalid-count'],undefined);assert.equal(all(v,'svg').length,1);assert.ok(all(v,'li').every(n=>n.props['data-status']==='pass'));}
}
// Incomplete/unknown never reports a proof of infeasibility or global optimum.
const unknown={...grid,input1:undefined};assert.equal(run(unknown).kind,'unknown');assert.equal(run(unknown).ranked,false);
assert.equal(run({...grid,input1:16}).kind,'none');
const partial={params:['x=0:0:3:1:X','y=0:0:2:1:Y'],relations:['let v=if(eq($x;0);div(1;0);$x)','solve|x,y|go|1|max|add($v;$y)']};const pr=run(partial);assert.equal(pr.kind,'found');assert.equal(pr.uncertain,3);assert.equal(pr.ranked,false);assert.equal(pr.candidates[0].score,5);
const tooMany={...partial,params:['x=0:0:24:1:X','y=0:0:24:1:Y']};assert.equal(run(tooMany).kind,'unsupported');
assert.equal(run({...partial,tracks:['x:0=0,4=3']}).kind,'unsupported');
const forged={...request(partial),expression:'0'};assert.equal(solveScene(partial,inputs(partial),0,forged).kind,'unsupported');
const reordered={...grid,relations:grid.relations.map(s=>s.replace('solve|solar,battery,grid','solve|grid,solar,battery')).reverse()};assert.deepEqual(run(grid),run(reordered));
const budget={params:['x=0:0:15:1:X','y=0:0:15:1:Y'],relations:[...Array.from({length:25},(_,i)=>`let v${i}=add(${Array.from({length:80},()=> '1').join(';')})`),'solve|x,y|go|0']};const br=run(budget);assert.equal(br.kind,'unknown');assert.equal(br.complete,false);assert.ok(br.tested<br.total);
// Preview requires an explicit user click, changes only local variables, undo
// restores the exact original values, stale callbacks cannot apply a result.
const draw=Scene.setup(allocation),button=(label)=>all(draw(),'button').find(x=>x.children===label),slider=label=>all(draw(),'input').find(x=>x.props['aria-label']===label);
await button('比较运粮方案').props.onClick();assert.equal(slider('派出船只').props.value,3);assert.equal(slider('每船往返次数').props.value,2);assert.ok(all(draw(),'dd').some(x=>typeof x.children==='string'&&x.children.includes('→')));
button('预演').props.onClick();assert.equal(slider('派出船只').props.value,3);assert.equal(slider('每船往返次数').props.value,4);assert.ok(all(draw(),'li').every(n=>n.props['data-status']==='pass'));
button('撤销预演').props.onClick();assert.equal(slider('每船往返次数').props.value,2);assert.ok(!button('预演'));await button('比较运粮方案').props.onClick();const stale=button('预演');slider('每船往返次数').props.onInput({target:{valueAsNumber:3}});stale.props.onClick();assert.equal(slider('每船往返次数').props.value,3);
console.log('PASS: three domains, canonical and actual SVG VNodes, exact multi-dimensional grid, independent oracles, deterministic ranking, unknown/budget boundaries, preview/undo/stale guards (mock Vue).');
// Native SVG zero extent is a valid non-painted state, not broken geometry.
const zero=renderScene({objects:['rect,5,5,0,10,p0','circle,5,5,0,p1','ellipse,5,5,0,5,p2','circle,50,40,5,p0']});assert.equal(zero.props['data-invalid-count'],undefined);assert.equal(all(zero,'svg').length,1);
assert.equal(all(renderScene({objects:['rect,5,5,0,10,p0','circle,5,5,0,p1']}),'svg').length,0);
assert.equal(renderScene({objects:['circle,5,5,-1,p0']}).props['data-invalid-count'],'1');
const four={params:['a=0:0:1:1:A','b=0:0:1:1:B','c=0:0:1:1:C','d=0:0:1:1:D'],relations:['solve|a,b,c,d|go|eq(add($a;$b;$c;$d);2)']};const f=run(four);assert.equal(f.total,16);assert.equal(f.matched,6);assert.equal(f.candidates.length,5);assert.equal(f.candidates[0].score,null);
console.log('PASS: zero-sized SVG no-paint state; negative dimensions rejected; four-dimensional unranked grid.');
