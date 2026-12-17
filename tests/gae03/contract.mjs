import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseCompositionMessage} from '../../src/wanshi/genui/parser/index.ts';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
import {validateCompositionFrame} from '../../src/wanshi/genui/renderer/validation.ts';
import {indexComposition} from '../../src/wanshi/genui/state/scope.ts';
import {createRoomState} from '../../src/wanshi/genui/isolation/rooms.ts';
import {egiProtocolFor,egiSlimProtocolFor} from '../../src/wanshi/text/egiProtocol.ts';
import {incrementalCompile} from '../../src/wanshi/genui/incrementalCompiler.ts';
import {render} from '../../src/wanshi/genui/primitives/shared.ts';
const scenes=JSON.parse(readFileSync(new URL('./scenes.json',import.meta.url),'utf8'));
for(const {id,doc,prose} of scenes){
 const result=parseCompositionMessage(prose+'\n```wanshi-ui\n'+JSON.stringify(doc)+'\n```',false);
 assert.equal(result.failed,false,JSON.stringify(result.errors));
 const spec=result.parts.find(p=>p.kind==='composition').spec;
 const index=indexComposition(spec),state=createRoomState(index,{persist:false});validateCompositionFrame(spec,{mode:'live'},state,index);
 function compare(a,b){for(const k of ['size','tone','weight','textAlign','gap','align'])if(k in (a.props??{}))assert.equal(b.props[k],a.props[k],`${id} ${a.type} ${k}`);assert.equal(a.type,b.type);(a.children??[]).forEach((c,i)=>compare(c,b.children[i]));}
 compare(doc.root,spec.root);
 const cache={},ids={issue:s=>s};const streamed=incrementalCompile(structuredClone(doc),[],cache,ids).spec;compare(doc.root,streamed.root);
 console.log('PASS wire and semantic validator',id);
}
for(const p of [egiProtocolFor('life'),egiProtocolFor('character'),egiSlimProtocolFor()]) {
 assert.match(p,/Text\([^\n]*size:\{sm\|md\|lg\}[^\n]*weight:\{normal\|medium\|strong\}[^\n]*textAlign:\{start\|center\|end\}/);
 assert.match(p,/Metric\([^\n]*size:\{sm\|md\|lg\}/);
 assert.match(p,/Row\+\([^\n]*baseline/);
}
const bad=normalizeCompositionSpec({schema:'wanshi-composition',version:1,root:{type:'Text',props:{text:'安全文字',size:'url(https://evil.example)',weight:'bold',textAlign:'right',tone:'muted'}}});
assert.equal(bad.root.props.size,undefined);assert.equal(bad.root.props.weight,'strong');assert.equal(bad.root.props.textAlign,'end');
const plain=render('Text',{text:'原有文字'},[]);assert.equal(plain.props.style.fontSize,undefined);assert.equal(plain.props.style.color,undefined);
const safe=render('Text',{text:'安全文字',size:'constructor',weight:'__proto__',textAlign:'url(x)',tone:'constructor'},[]);assert.ok(Object.values(safe.props.style).every(x=>x===undefined));
assert.equal(render('Row',{align:'baseline'},[]).props.style.alignItems,'baseline');
assert.equal(render('Container',{gap:0},[]).props.style.gap,'0px');
console.log('PASS all three supply paths, legacy default, aliases, invalid CSS-token isolation');
