// Dependency-free Scene unit-test harness. Deliberately mocks only Vue
// reactive/VNode plumbing and CSS. NOT a Vue/browser/build validation.
import {existsSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const vue=`export function h(type,props,children){if(arguments.length===2&&(Array.isArray(props)||typeof props==='string')){children=props;props={}}return {type,props:props??{},children}};export const reactive=x=>x;export const ref=value=>({value});export const computed=fn=>({get value(){return fn()}});export const defineComponent=x=>x;export const watch=()=>{};export const toRaw=x=>x;export const markRaw=x=>x;export const shallowRef=v=>({value:v});export const nextTick=fn=>Promise.resolve().then(fn);export const onMounted=fn=>{};export const onBeforeUnmount=fn=>{};export const provide=()=>{};export const inject=()=>undefined;export const withDirectives=(v)=>v;export const cloneVNode=v=>v;export const createCommentVNode=()=>({});export const isVNode=()=>false;export const readonly=x=>x;export const getCurrentInstance=()=>null;export const createApp=()=>({mount(){},use(){return this}});export const onUnmounted=fn=>{globalThis.__egiTestUnmountHooks?.push(fn)};`;
export async function resolve(s,c,next){
 if(s==='vue')return {url:'data:text/javascript,'+encodeURIComponent(vue),shortCircuit:true};
 if(s.endsWith('.vue'))return {url:'data:text/javascript,export default {}',shortCircuit:true};
 if(s.endsWith('.css'))return {url:'data:text/javascript,export{}',shortCircuit:true};
 if(s.startsWith('.')&&c.parentURL){const p=fileURLToPath(new URL(s,c.parentURL));if(existsSync(p)&&statSync(p).isDirectory())return next(s+'/index.ts',c);if(!existsSync(p)&&existsSync(p+'.ts'))return next(s+'.ts',c);}
 return next(s,c);
}
