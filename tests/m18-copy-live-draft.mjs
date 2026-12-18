import assert from 'node:assert/strict';
import {normalizeWireEnvelopeWithReason} from '../src/wanshi/genui/wireBudget.ts';
import {authoredArtifactMark,localDraftArtifactMark,hasLocalDraftArtifacts,hasAuthoredArtifacts} from '../src/wanshi/genui/artifactSource.ts';
const legacyText=()=>({type:'Text',props:{text:'原来的两句。'}});
const prepare=()=>({schema:'wanshi-composition',version:1,state:{line:'当前的稿',tab:1,private:''},root:{type:'Column',children:[
 {type:'Container',props:{artifactTitle:'私稿'},children:[
  legacyText(),
  {type:'Text',bind:{text:{state:'line'}}},
  {type:'Text',props:{text:'看得到时才可复制'},when:{op:'eq',args:[{ref:'tab'},{literal:0}]}},
  {type:'Input',props:{name:'line',label:'改稿'},bind:{value:{state:'line'}}},
  {type:'Input',props:{name:'private',label:'私字'},bind:{value:{state:'private'}}},
 ]},
 {type:'Container',props:{artifactTitle:'独立旧作'},children:[legacyText()]},
 legacyText(),
]}});
const d=prepare();
const spec=normalizeWireEnvelopeWithReason(d,false,true).spec;
assert.equal(spec,d);
assert.equal(hasLocalDraftArtifacts(spec),true);
assert.equal(hasAuthoredArtifacts(spec),true);
const [left,right,foreign]=d.root.children;
assert.equal(localDraftArtifactMark(left),'draft-document');
assert.equal(localDraftArtifactMark(left.children[0]),'text');
assert.equal(localDraftArtifactMark(left.children[1]),'text');
assert.equal(localDraftArtifactMark(left.children[2]),'text');
assert.equal(localDraftArtifactMark(left.children[3]),undefined);
assert.equal(localDraftArtifactMark(left.children[4]),undefined);
assert.equal(localDraftArtifactMark(right),undefined);
assert.equal(localDraftArtifactMark(foreign),undefined);
assert.equal(authoredArtifactMark(right),'document');
const formal=prepare();
formal.root.children.push({type:'Disclosure',props:{label:'隐藏的正式动作'},children:[{type:'Button',props:{label:'提交',action:{type:'submitIntent',value:'确认行动'}}}]});
assert.equal(hasLocalDraftArtifacts(normalizeWireEnvelopeWithReason(formal,false,true).spec),false);
const creation=prepare();
assert.equal(hasLocalDraftArtifacts(normalizeWireEnvelopeWithReason(creation).spec),false);
const old=prepare();
assert.equal(hasLocalDraftArtifacts(normalizeWireEnvelopeWithReason(old,true,true).spec),false);
const onlyData=prepare();
onlyData.root.children[0].children[1]={type:'Text',bind:{text:{data:'not.a.local.editor'}}};
onlyData.root.children[0].children.splice(2,1);
assert.equal(hasLocalDraftArtifacts(normalizeWireEnvelopeWithReason(onlyData,false,true).spec),false);
console.log('PASS editor-visible source marks only, private inputs and sibling scope protected, confirmation/creation/old generic parser not granted');

