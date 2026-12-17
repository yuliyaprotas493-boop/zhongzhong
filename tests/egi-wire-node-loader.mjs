// Wire parser tests use production parser/normalizer; mock Vue/SFC only.
import {resolve as sceneResolve} from './egi-scene-node-loader.mjs';
// No Vue instance is mounted by this parser harness; the renderer resolves its own chart map.
const vue=`export const provide=()=>{};export const inject=(_,fallback)=>fallback;export function h(type,props,children){return {type,props:props??{},children}};export const reactive=x=>x;export const ref=value=>({value});export const shallowRef=ref;export const computed=fn=>({get value(){return fn()}});export const defineComponent=x=>x;export const watch=()=>{};export const onUnmounted=()=>{};export const onBeforeUnmount=()=>{};export const onMounted=()=>{};export const getCurrentInstance=()=>null;export const nextTick=fn=>Promise.resolve().then(fn);export const cloneVNode=x=>({...x});export const isVNode=x=>!!x?.type;export const withDirectives=x=>x;export const createCommentVNode=x=>({type:'comment',children:x});export const toRaw=x=>x;export const readonly=x=>x;`;
export async function resolve(s,c,next){
 if(s==='vue')return {url:'data:text/javascript,'+encodeURIComponent(vue),shortCircuit:true};
 if(s.endsWith('.vue'))return {url:'data:text/javascript,export default {}',shortCircuit:true};
 return sceneResolve(s,c,next);
}
