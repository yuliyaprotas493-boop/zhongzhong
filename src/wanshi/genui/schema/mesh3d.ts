import { SCENE_INPUTS } from './scene';

/** Model data only. No shaders, URL, script, textures, or game-state access. */
export const MESH3D_LIMIT=Object.freeze({vertices:96,faces:160,coordinate:1024,pitch:70});
export const MESH3D_DEFORM_LIMIT=Object.freeze({label:64,expression:160,steps:120,displacement:.65,work:8192});
export type Vertex3=readonly [number,number,number];
export type Face3=readonly [number,number,number,string];
export type Mesh3DDeform=Readonly<{
 control:readonly [string,number,number,number,number];
 offset:readonly [string|0,string|0,string|0];
 input?:typeof SCENE_INPUTS[number];
}>;
export type Mesh3D=Readonly<{vertices:readonly Vertex3[];faces:readonly Face3[];view?:readonly [number,number];deform?:Mesh3DDeform}>;
type Dict=Record<string,unknown>;
const plain=(v:unknown):v is Dict=>{
 if(!v||typeof v!=='object'||Array.isArray(v))return false;
 const p=Object.getPrototypeOf(v);return p===null||p===Object.prototype;
};
const finite=(v:unknown,cap:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=cap;
/** Pure declared control. The render-only evaluator receives only these four
 * variables; no expression can reach a room, a prop, a clock or any data source. */
function validDeform(v:unknown,record:(v:unknown)=>v is Dict):v is Mesh3DDeform{
 if(!record(v)||Object.keys(v).some(k=>k!=='control'&&k!=='offset'&&k!=='input'))return false;
 const {control,offset,input}=v,c=MESH3D_DEFORM_LIMIT;
 if(input!==undefined&&!SCENE_INPUTS.some(name=>name===input))return false;
 if(!Array.isArray(control)||control.length!==5||!Array.isArray(offset)||offset.length!==3)return false;
 const [label,initial,min,max,step]=control;
 if(typeof label!=='string'||!label.trim()||label.length>c.label||/[\r\n]/.test(label)||
    ![initial,min,max,step].every(n=>finite(n,MESH3D_LIMIT.coordinate))||min>=max||step<.01||initial<min||initial>max)return false;
 const count=(max-min)/step, start=(initial-min)/step;
 const aligned=(n:number)=>Math.abs(n-Math.round(n))<1e-8;
 if(count<1||count>c.steps+1e-8||!aligned(count)||!aligned(start))return false;
 return offset.every(e=>e===0||(typeof e==='string'&&e.length<=c.expression&&e.trim()&&
   /^[0-9.a-z$+*/%(); \-]+$/.test(e)&&[...e.matchAll(/\$([a-z][a-z0-9]*)/g)].every(m=>['x','y','z','p'].includes(m[1]!))))&&
  offset.some(e=>typeof e==='string'&&/\$p\b/.test(e));
}
export function mesh3D(value:unknown,record:(v:unknown)=>v is Dict=plain):value is Mesh3D{
 if(!record(value)||Object.keys(value).some(k=>!['vertices','faces','view','deform'].includes(k)))return false;
 const {vertices,faces,view,deform}=value,c=MESH3D_LIMIT;
 if(deform!==undefined&&!validDeform(deform,record))return false;
 if(!Array.isArray(vertices)||vertices.length<3||vertices.length>c.vertices||!Array.isArray(faces)||faces.length<1||faces.length>c.faces)return false;
 if(view!==undefined&&(!Array.isArray(view)||view.length!==2||!finite(view[0],360)||!finite(view[1],c.pitch)))return false;
 for(const v of vertices)if(!Array.isArray(v)||v.length!==3||!finite(v[0],c.coordinate)||!finite(v[1],c.coordinate)||!finite(v[2],c.coordinate))return false;
 for(const f of faces){
  if(!Array.isArray(f)||f.length!==4||typeof f[3]!=='string'||!/^#[0-9a-fA-F]{6}$/.test(f[3]))return false;
  const [a,b,k]=f;
  if([a,b,k].some(n=>!Number.isInteger(n)||n<0||n>=vertices.length)||a===b||b===k||a===k)return false;
  const u=vertices[a]!,v=vertices[b]!,w=vertices[k]!;
  const x=v[0]-u[0],y=v[1]-u[1],z=v[2]-u[2], i=w[0]-u[0],j=w[1]-u[1],l=w[2]-u[2];
  if(Math.hypot(y*l-z*j,z*i-x*l,x*j-y*i)<1e-8)return false;
 }
 return true;
}
