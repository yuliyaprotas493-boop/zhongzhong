import assert from 'node:assert/strict'
import { sealPreviousInputs } from '../src/wanshi/genui/renderer/carryDraft.ts'
import { createLocalState } from '../src/wanshi/genui/state/index.ts'
import { indexComposition } from '../src/wanshi/genui/state/scope.ts'
import { createReceipt, readStoredReceipt } from '../src/wanshi/genui/isolation/replay.ts'
import { ROOT_ADDR } from '../src/wanshi/genui/state/keys.ts'
const bind = key => ({ value: { state:key } })
const ctrl = (name, props={}, when) => ({type:'Input',props:{name,label:name,...props},bind:bind(name), ...(when && {when})})
const spec = {schema:'wanshi-composition',version:1,state:{'去向':'','会刊':'','展报':'','暂缓':'','旧笺':'','私藏':'','行动':'','子栏':'',},root:{type:'Column',children:[
 ctrl('去向'),ctrl('会刊',{}, {op:'eq',args:[{ref:'去向'},{literal:'展览'}]}),
 {type:'Column',when:{literal:false},children:[ctrl('展报')]},
 ctrl('暂缓',{disabled:true}),{type:'Collapse',props:{label:'另页',open:false},children:[ctrl('旧笺')]},
 {type:'Column',state:{'房内值':''},children:[ctrl('房内值'),ctrl('子栏')]},ctrl('行动'),
]}}
const index=indexComposition(spec)
const state=createLocalState(spec.state,undefined,undefined,{index,persist:false})
const stored={validated:true,...createReceipt(state).receipt}
const fullHash=stored.stateHash
// Direct state setup models old values an input held before it became hidden.
// Production still only copies current visible/allowed controls from this state.
for (const [key,value] of Object.entries({'去向':'展览','会刊':'可公开','展报':'不公开','暂缓':'不要写',
  '旧笺':'曾在折页输入','私藏':'无控件','行动':'不可提交','子栏':'可公开子栏'})) assert.ok(state.set(key,value))
assert.ok(state.viewFor(spec.root.children[5].children[0]).set('房内值','房内不可越权'))
assert.equal(sealPreviousInputs({spec,state},stored),false,'legacy exact-ID cross-turn carry did not become looser')
assert.equal(sealPreviousInputs({spec,state},stored,true),true)
assert.equal(stored.stateHash,fullHash)
assert.equal(stored.submitted,undefined)
assert.equal(stored.settlement,undefined)
assert.deepEqual({...stored.state[ROOT_ADDR]}, {...spec.state,'去向':'展览','会刊':'可公开','子栏':'可公开子栏'})
assert.equal(Object.values(stored.state).some(v=>v['房内值']==='房内不可越权'),false)
assert.equal(readStoredReceipt(stored).kind,'ok')
assert.equal(sealPreviousInputs({spec,state},{...stored,stateHash:'different-panel'},true),false)
console.log('Stopping snapshots only visible writable draft values; no IDs required, pending values remain unsubmitted, hidden/disabled/room fields stay omitted.');

