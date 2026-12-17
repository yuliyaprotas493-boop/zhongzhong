import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
import {validateCompositionFrame} from '../../src/wanshi/genui/renderer/validation.ts';
import {indexComposition} from '../../src/wanshi/genui/state/scope.ts';
import {createRoomState} from '../../src/wanshi/genui/isolation/rooms.ts';
import {layoutGap} from '../../src/wanshi/genui/art-policy/compositionLayout.ts';
const scenes=JSON.parse(readFileSync(new URL('./scenes.json',import.meta.url),'utf8'));
for(const {id,doc} of scenes){const normalized=normalizeCompositionSpec(doc);const index=indexComposition(normalized);const state=createRoomState(index,{persist:false});validateCompositionFrame(normalized,{mode:'live'},state,index);console.log('PASS canonical fixture',id);}
assert.equal(layoutGap('Column',undefined),3);assert.equal(layoutGap('Grid',undefined),2);assert.equal(layoutGap('Grid',0),0);assert.equal(layoutGap('Row',4),4);
import {egiProtocolFor,egiSlimProtocolFor} from '../../src/wanshi/text/egiProtocol.ts';
for(const [phase,protocol] of [['life',egiProtocolFor('life')],['character',egiProtocolFor('character')],['slim',egiSlimProtocolFor()]]){
 const doc=JSON.parse(protocol.match(/：({"schema":"wanshi-composition".*?})。节点/)[1]);
 const normalized=normalizeCompositionSpec(doc),index=indexComposition(normalized),state=createRoomState(index,{persist:false});
 validateCompositionFrame(normalized,{mode:'live'},state,index);
 console.log('PASS supplied example',phase);
}
