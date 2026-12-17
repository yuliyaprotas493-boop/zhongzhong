import assert from 'node:assert/strict';
import {scene} from './fixture.mjs';
import {parseCompositionMessage} from '../../src/wanshi/genui/parser/index.ts';
import {incrementalCompile} from '../../src/wanshi/genui/incrementalCompiler.ts';
import {indexComposition} from '../../src/wanshi/genui/state/scope.ts';
import {createRoomState} from '../../src/wanshi/genui/isolation/rooms.ts';
import {validateCompositionFrame} from '../../src/wanshi/genui/renderer/validation.ts';
import {compositionProfiles,gridChildBasis,layoutAttributes} from '../../src/wanshi/genui/art-policy/compositionLayout.ts';
import {egiProtocolFor,egiSlimProtocolFor} from '../../src/wanshi/text/egiProtocol.ts';
const doc=scene(),result=parseCompositionMessage('```wanshi-ui\n'+JSON.stringify(doc)+'\n```',false);
assert.equal(result.failed,false,JSON.stringify(result.errors));const spec=result.parts.find(x=>x.kind==='composition').spec;const index=indexComposition(spec);validateCompositionFrame(spec,{mode:'live'},createRoomState(index,{persist:false}),index);
const grid=spec.root.children[2], stream=incrementalCompile(structuredClone(doc),[],{},{issue:s=>s}).spec.root.children[2];assert.deepEqual(stream.children.map(n=>n.props?.span),grid.children.map(n=>n.props?.span));
const profiles=compositionProfiles(spec.root);assert.equal(profiles.get(grid).spanned,true);assert.equal(profiles.get(grid.children[2]).lane,'full');assert.equal(layoutAttributes(profiles.get(grid.children[0]))['data-layout-lane'],'compact');assert.equal(layoutAttributes(profiles.get(grid.children[0])).style['--adaptive-span'],'2');assert.match(gridChildBasis(grid,profiles.get(grid)),/min\(var\(--adaptive-span,1\),3\)/);
for(const p of [egiProtocolFor('life'),egiProtocolFor('character'),egiSlimProtocolFor()])assert.ok(p.includes('Column/Row/Container.props.span'));
assert.ok(egiSlimProtocolFor().length<egiProtocolFor('life').length/2);
// Only explicit spans activate the new layout. Malformed input is ignored; full text retains priority.
const regular={type:'Grid',props:{columns:2},children:[{type:'Column',props:{span:'2'},children:[{type:'Text',props:{text:'甲'}}]},{type:'Text',props:{text:'乙'}}]};const ordinary=compositionProfiles(regular);assert.equal(ordinary.get(regular).spanned,false);assert.equal(ordinary.get(regular.children[0]).span,undefined);
const full={type:'Grid',props:{columns:2},children:[{type:'Column',props:{span:2},children:[{type:'Text',props:{text:'正文'.repeat(60)}}]}]};const fp=compositionProfiles(full);assert.equal(fp.get(full).spanned,false);assert.equal(fp.get(full.children[0]).lane,'full');
console.log('PASS actual wire, semantic and incremental compile; explicit spans, full lane, malformed span, three supply paths');
