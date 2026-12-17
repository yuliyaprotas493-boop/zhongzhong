// Renderer event-path regression. Vue's lifecycle/VNode plumbing is stubbed by
// the existing loader; this does not claim a real browser mount passed.
import assert from 'node:assert/strict';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
import {renderComposition} from '../../src/wanshi/genui/renderer/index.ts';
const wire={schema:'wanshi-composition',version:1,state:{姓名:''},root:{type:'Column',children:[
 {type:'Input',props:{name:'姓名',label:'姓名'},bind:{value:{state:'姓名'}}},
 {type:'Button',props:{label:'开始',action:{type:'submitIntent',value:'落笔定命'}}}
]}};
function find(v,name){if(!v||typeof v!=='object')return;if(v.type?.name===`Genui${name}`)return v;for(const c of Array.isArray(v.children)?v.children:v.children?.default?.()??[]){const x=find(c,name);if(x)return x;}}
const emit=(node,component,prop,value)=>node.props.onAction({component,prop,value,userInitiated:true});
for(const morph of [false,true]){
 let visible=true;const intents=[];
 const rendered=renderComposition(normalizeCompositionSpec(structuredClone(wire)),'fallback',{mode:'live',isVisible:()=>visible,allowedIntents:['落笔定命'],onIntent:i=>intents.push(i),...(morph?{morphKeys:new Map()}: {})});
 assert.equal(rendered.ok,true,JSON.stringify(rendered));
 const mount=()=>{globalThis.__egiTestUnmountHooks=[];const draw=rendered.vnode.type.setup(rendered.vnode.props);const hooks=globalThis.__egiTestUnmountHooks.slice();return {draw,unmount:()=>hooks.forEach(fn=>fn())};};
 const a=mount(), oldInput=find(a.draw(),'Input'),oldButton=find(a.draw(),'Button');
 emit(oldInput,'Input','value','小满');assert.equal(rendered.state.get('姓名'),'小满');
 a.unmount();assert.equal(rendered.session.destroyed,true);
 emit(oldButton,'Button','action',null);assert.equal(intents.length,0);
 const b=mount();const nextInput=find(b.draw(),'Input'),nextButton=find(b.draw(),'Button');
 emit(nextInput,'Input','value','沈青');assert.equal(rendered.state.get('姓名'),'沈青',`remount ${morph}: current input must not inherit destroyed session`);
 emit(nextButton,'Button','action',null);assert.deepEqual(intents,['落笔定命']);
 emit(oldInput,'Input','value','迟到');emit(oldButton,'Button','action',null);assert.equal(rendered.state.get('姓名'),'沈青');assert.equal(intents.length,1);
 visible=false;emit(nextButton,'Button','action',null);assert.equal(intents.length,1);
 b.unmount();visible=true;emit(nextButton,'Button','action',null);assert.equal(intents.length,1);
}
delete globalThis.__egiTestUnmountHooks;
console.log('PASS remount both wrapper and morph surface; preserved draft; expired events fail closed');
