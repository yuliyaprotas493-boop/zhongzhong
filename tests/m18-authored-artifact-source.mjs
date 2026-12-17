import assert from 'node:assert/strict';
import { authoredArtifactMark, hasAuthoredArtifacts, noteAuthoredArtifacts } from '../src/wanshi/genui/artifactSource.ts';
import { normalizeWireEnvelopeWithReason } from '../src/wanshi/genui/wireBudget.ts';

const text = s => ({ type:'Text', props:{text:s} });
const doc = (title,...children) => ({ type:'Container', props:{ artifactTitle:title }, children });
const envelope = root => ({ schema:'wanshi-composition', version:1, state:{ 隐私:'NO_A', 草稿:'NO_B' },root });
const prose=text('一份独立作品。'), other=text('同名作品，不共用正文。'), hidden=text('NO_HIDDEN');
hidden.when={literal:false};
const rebound={type:'Text',bind:{text:{state:'隐私'}}};
const disguised={type:'Text',props:{text:{state:'草稿'}}};
const otherBranch={type:'Column',repeat:'dash.items',children:[text('NO_REPEAT')]};
const badTable={type:'DataGrid',props:{ columns:[{key:'a',label:'公开'}],rows:[{a:{ref:'草稿'}}]}};
const table={type:'DataGrid',props:{ columns:[{key:'a',label:'公开'},{key:'b',label:'状态'}],rows:[{a:0,b:false,privateMemo:'NO_ROW_METADATA'}]}};
const first=doc('同名',prose,hidden,rebound,disguised,otherBranch,badTable,table);
const second=doc('同名',other);
const normal={type:'Container',children:[text('普通正文')]};
const spec=envelope({type:'Column',children:[first,second,normal]});
noteAuthoredArtifacts(spec);
assert(hasAuthoredArtifacts(spec));
assert.equal(authoredArtifactMark(first),'document');
assert.equal(authoredArtifactMark(second),'document');
assert.equal(authoredArtifactMark(prose),'text');
assert.equal(authoredArtifactMark(other),'text');
assert.equal(authoredArtifactMark(table),'table');
for(const ineligible of [normal,normal.children[0],rebound,hidden,disguised,otherBranch.children[0],badTable]) {
  assert.equal(authoredArtifactMark(ineligible),undefined);
}
assert.equal(hasAuthoredArtifacts(structuredClone(spec)),false);
const normalized=normalizeWireEnvelopeWithReason(structuredClone(spec));
assert.ok(normalized.spec && hasAuthoredArtifacts(normalized.spec));
assert.equal(authoredArtifactMark(normalized.spec.root.children[0]),'document');
assert.equal(authoredArtifactMark(normalized.spec.root.children[0].children[0]),'text');
const nested=doc('外部',doc('内部',text('内文')));
const nestedSpec=envelope(nested);
noteAuthoredArtifacts(nestedSpec);
assert.equal(authoredArtifactMark(nested),undefined);
assert.equal(authoredArtifactMark(nested.children[0]),'document');
console.log('authored artifact scope/provenance: PASS');
