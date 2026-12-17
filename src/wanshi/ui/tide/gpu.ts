import {sow,meadow,nearest,joints} from './sward'
import selectShader from './mesh/cull_select.wgsl?raw'
import { COUNT,FIRST,SEATS,type Bloom } from './floret'
import {glaze,columns,narrow,strip} from './glaze'
import type {Renderer} from './render'
import {stitches} from './land'
import {STREAM_BYTES} from './weather'

// Device stays optional: Chromium 121 and iOS 26 do not share a single
// TypeScript WebGPU declaration. Keep the boundary within this lazy module.
type NativeGPU=Record<string,any>
type Pipe={getBindGroupLayout:(i:number)=>object}
const defs=`
struct U{view:mat4x4f, s:vec4f, air:vec4f, fog:vec4f, ofs:vec4u, impulse:vec4f, ball:vec4f, tap:vec4f};
@group(0) @binding(0) var<uniform> u: U;
`
const heaven=defs+glaze('sky',true)+glaze('grain',true)+`
struct Cloud{@builtin(position) p:vec4f,@location(0) light:vec3f}
@vertex fn screen(@builtin(vertex_index) i:u32)->Cloud{
 let cols=select(${columns}u,${narrow}u,u.s.x*10.<u.s.y*8.);
 let stride=cols*2u+4u;
 let r=i/stride;
 let row=u32(clamp(i32(i-r*stride)-1,0,i32(cols*2u+1u)));
 let x=row/2u;
 let ray=u.view*vec4f(.0,.0,-11.,1.);
 let land=bendWorld(u.s.x/u.s.y,u.impulse.y);
 let px=interior(f32(x)/f32(cols),u.s.x/u.s.y,land.w);
 let edge=divide(u.s,ray,px,land);
 let y=lens(f32(r+(row&1u)),edge);
 let v=vec2f(px,y);
 let c=tone(v,u.s,u.air,u.fog,u.ball,u.impulse,u.tap,ray);
 let atmosphere=haze(c,vec4f(vec3f(y)-edge.xyz,edge.w));
 let finalSky=sunrise(atmosphere,vec2f((px-.5)*u.s.x/u.s.y,y),edge,land,u.fog,u.impulse.y);
 return Cloud(vec4f(v*vec2f(2.0,-2.0)+vec2f(-1.0,1.0),1.0,1.0),finalSky);
}
@fragment fn color(cloud:Cloud)->@location(0) vec4f{
 return vec4f(grain(cloud.light,cloud.p.xy),1.0);
}
`
const reed=defs+glaze('grass',true)+glaze('awn',true)+`
 @group(0) @binding(1) var<storage,read> grove:array<vec4f>;
 struct Leaf{@builtin(position) p:vec4f,@location(0) c:vec4f,@location(1) edge:vec3f}
 @vertex fn plant(@builtin(vertex_index)id:u32)->Leaf{
  let j=id/${2*(joints+2)}u;
  let i=u32(clamp(i32(id%${2*(joints+2)}u)-1,0,${2*joints+1}));
  let root=grove[2u*j];let form=grove[2u*j+1u];
  let f=f32(i/2u)/${joints}.;
  let side=f32(i%2u)*2.-1.;
  let world=rachis(root,form,f,u.s,u.fog,u.impulse);
  let tint=dew(root,form,f,u.s,u.fog,u.impulse,u.air);
  let p=foothold(u.view*vec4f(world.xyz,1.),root,form,f,u.s,u.impulse);
  let unit=world.w*side*2.*p.w*stalkScale(root,u.impulse);
  return Leaf(vec4f(p.x+unit*u.s.y/u.s.x,p.y-unit*form.x,p.z,p.w),behind(p,tint,root,u.ball,u.s),vec3f(side,f,form.w*smoothstep(.91,1.16,root.y)*(1.-smoothstep(1.77,2.39,root.y))));
 }
 @fragment fn ink(l:Leaf)->@location(0) vec4f{
  return fieldLight(l.c,l.edge);
 }`
const surfaces=defs+glaze('land',true)+`
struct Entry { data:u32, first:u32, h1:u32, h2:u32, count:u32, cid:u32 };
@group(0) @binding(1) var<storage,read> basis:array<vec4f>;
@group(0) @binding(2) var<storage,read> field:array<u32>;
@group(0) @binding(3) var<storage,read> visible:array<Entry>;
struct Paint{ @builtin(position) p:vec4f, @location(0) c:vec3f,@location(1) w:f32 }
fn draw(j:u32,solid:bool)->Paint{
 let xyz=bitcast<vec3f>(vec3u(field[j],field[j+1u],field[j+2u]));
 let code=unpack4x8unorm(field[j+3u]).bgra;
 let w=bitcast<f32>(field[j+4u]);
 let id=u32(abs(w))*4u;
 let bx=basis[id];let by=basis[id+1u];let bz=basis[id+2u];let opt=basis[id+3u];
 let p=world(xyz,bx,by,bz,opt);
 let pv=u.view*vec4f(p,1.0);
 if(solid){return Paint(pv,rind(xyz,opt,code,u.fog,u.impulse.y),0.0);}
 let basisX=vec3f(u.view[0].x,u.view[1].x,u.view[2].x)*u.s.x/u.s.y;
 let basisY=vec3f(u.view[0].y,u.view[1].y,u.view[2].y);
 let n=beam(code,bx,by,bz,opt,u.s,basisX,basisY);
 let edge=sign(w);
 let pos=pv.xy+edge*n.xy*n.z*2.0*pv.w/u.s.xy;
 return Paint(vec4f(pos,pv.zw),light(xyz,opt,code,n,u.fog,u.air,u.s),edge);
}
@vertex fn hull(@builtin(vertex_index) vx:u32)->Paint {return draw(vx*5u,true);}
@vertex fn build(@builtin(vertex_index) vx:u32, @builtin(instance_index) ii:u32)->Paint {
 let bucket=vx>>9u;
 let q=visible[u.ofs[bucket]+ii];
 let local=vx&511u;
 if(local>=(q.count&255u)*2u){return Paint(vec4f(2.0,2.0,2.0,1.0),vec3f(0.0),0.0);}
 return draw((q.first+local)*5u,false);
}
@fragment fn ink(a:Paint)->@location(0) vec4f{let light=a.c*exp2(-5.62*a.w*a.w);return vec4f(light,.916*max(light.r,max(light.g,light.b)));}
`
const ember=defs+glaze('lamp',true)+`
@group(0) @binding(1) var<storage,read> basis:array<vec4f>;
struct Beam{@builtin(position) p:vec4f, @location(0) q:vec2f, @location(1) kind:f32,@location(2) opacity:f32}
@vertex fn spot(@builtin(vertex_index) i:u32)->Beam{
 let k=i%6u;
 let q=vec2f(select(-1.0,1.0,k==1u||k==4u||k==5u),select(-1.0,1.0,k==2u||k==3u||k==5u));
 let particle=i/6u;
 if(particle<${COUNT}u){
   let n=particle+${FIRST}u;
   let j=4u*n;
   let opt=basis[j+3u];
   let point=mote(basis[j],basis[j+1u],basis[j+2u],opt,basis[${SEATS*4}u+n]);
   let center=u.view*point;
   let ray=refractLight(opt,u.s,u.air,f32(n));
   let xy=center.xy+q*2.0*ray.x*center.w/u.s.xy;
   return Beam(vec4f(xy,center.zw),q,-f32(n),ray.y*(1.-.817*smoothstep(.11,.463,u.impulse.y)));
 }
 let kind=f32(particle-${COUNT}u);
 let pos=dance(kind,u.s,u.air,u.ball,u.impulse,u.tap,u.view*vec4f(.0,.0,-11.,1.));
 let v=pos.xy+drift(kind,q,u.air,pos)*vec2f(u.s.y/u.s.x,1.0);
 return Beam(vec4f(v*vec2f(2.0,-2.0)+vec2f(-1.0,1.0),0.0,1.0),q,kind,pos.w);
}
@fragment fn shine(l:Beam)->@location(0) vec4f{return vec4f(twinkle(l.q,l.kind,l.opacity,u.fog),0.0);}
`
export async function globe(canvas:HTMLCanvasElement,{land,solid}:Bloom,lost:()=>void):Promise<Renderer|undefined>{
 const gpu=(navigator as any).gpu as NativeGPU|undefined
 const adapter=await gpu?.requestAdapter({powerPreference:'low-power'})
 if(!gpu||!adapter)return
 const d:NativeGPU=await adapter.requestDevice()
 const context=(canvas as any).getContext('webgpu')
 if(!context){d.destroy();return}
 let alive=true
 const drop=()=>{if(alive){alive=false;context.unconfigure();d.destroy()}}
 try{
 const format=gpu.getPreferredCanvasFormat()
 context.configure({device:d,format,alphaMode:'opaque'})
 function buf(size:number|Uint32Array,usage=128){
  const bytes=typeof size==='number'?size:size.byteLength
  const b=d.createBuffer({size:Math.max(4,bytes),usage:usage|8})
  if(typeof size!=='number')d.queue.writeBuffer(b,0,size)
  return b
 }
 const {table,pool,raw,caps,roots,refined}=land.pack()
 const n=land.clusters.length,groups=land.pages.length
 const offset=[0,caps[0],caps[0]+caps[1],caps[0]+caps[1]+caps[2]]
 const uniforms=buf(560,64), view=buf(176,64),poses=buf(SEATS*80), atmosphere=buf(STREAM_BYTES)
 const visible=buf(n*24), control=buf(208,128|256|4)
 // First-index addresses retain the culler's 512-entry bucket stride.
 const seam=new Uint32Array(2048)
 for(let b=0;b<4;b++)stitches(seam,[144,252,336,384][b],b*512)
 const loom=buf(seam,16)
 const field=buf(land.u.subarray(0,land.cursor)),heart=buf(solid.u.subarray(0,solid.cursor))
 const pageReq=buf(groups*4)
 const store=[uniforms,buf(raw),buf(table),visible,control,pageReq,buf(groups*4),buf(n*16),buf(pool)]
 const clear=d.createTexture({format:'r8unorm',size:[1,1,1],usage:4})
 const module=(code:string)=>d.createShaderModule({code})
 const cull=module(selectShader),screen=module(heaven),world=module(surfaces)
 const compute=(entryPoint:string)=>d.createComputePipelineAsync({layout:'auto',compute:{module:cull,entryPoint}})
 const program=(m:object,v:string,f:string,state:boolean,additive=false)=>d.createRenderPipelineAsync({
    layout:'auto',vertex:{module:m,entryPoint:v},fragment:{module:m,entryPoint:f,targets:[{format,blend:additive?{color:{srcFactor:'one',dstFactor:f==='ink'?'one-minus-src-alpha':'one'},alpha:{srcFactor:'zero',dstFactor:'one'}}:undefined}]},
    primitive:{topology:v==='screen'||v==='plant'?'triangle-strip':'triangle-list'},depthStencil:{format:'depth24plus',depthWriteEnabled:state&&!additive,depthCompare:state?'less':'always'}
 })
 // A small, single draw of live, shaded geometry between sky and silk.
 const air=module(`
 struct Patch{ @builtin(position) p:vec4f,@location(0) c:vec4f }
 @group(0) @binding(0) var<storage,read> stream:array<vec4f>;
 @vertex fn flutter(@builtin(vertex_index) k:u32)->Patch{
  let v=stream[k];
  let color=unpack4x8unorm(u32(v.z)).bgr;
  return Patch(vec4f(v.xy,.95,1.),vec4f(color*v.w,v.w));
 }
 @fragment fn ink(p:Patch)->@location(0) vec4f{return p.c;}`)
 const [reset,cut,sky,opaque,build,light,ribbon,grass]=await Promise.all([compute('reset_indirect'),compute('cull_phase1'),program(screen,'screen','color',false),program(world,'hull','ink',true),program(world,'build','ink',true,true),program(module(ember),'spot','shine',false,true),program(air,'flutter','ink',false,true),program(module(reed),'plant','ink',false,true)])
 const group=(pipe:Pipe,bs:object[],start=0)=>d.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:bs.map((buffer,j)=>({binding:start+j,resource:{buffer}}))})
 const resetB=group(reset,[control],4),cutB=group(cut,store)
 const hiz=d.createBindGroup({layout:cut.getBindGroupLayout(1),entries:[{binding:0,resource:clear.createView()}]})
 const grassB=group(grass,[view,buf(sow())])
 const lightB=group(light,[view,poses]),ribbonB=group(ribbon,[atmosphere])
 const skyB=group(sky,[view]),hullB=group(opaque,[view,poses,heart]),buildB=group(build,[view,poses,field,visible])
 const rawData=new ArrayBuffer(560),f=new Float32Array(rawData),u=new Uint32Array(rawData)
 const eye=new Float32Array(44)
 new Uint32Array(eye.buffer).set(offset,28)
 u[115]=0;u[119]=n;u[122]=1;u[123]=n;u[131]=groups;u.set(offset,132);u.set(caps,136)
 let depth:NativeGPU|undefined,frames=0,sampling=false,error=false
 d.lost.then((r:NativeGPU)=>{if(alive){console.warn('WebGPU device lost',r.reason,r.message);lost()}})
 d.addEventListener('uncapturederror',(e:any)=>{
  if(error||!alive)return
  error=true;console.warn('虚拟网格已切回兼容画面',e.error.message);lost()
 })
 // Infrequent asynchronous GPU counters (not an estimate from CPU work).
 canvas.dataset.groups=roots+'+'+refined
 function readback(encoder:NativeGPU){
   if(sampling)return
   sampling=true
   const tmp=d.createBuffer({size:32,usage:1|8})
   encoder.copyBufferToBuffer(control,176,tmp,0,32)
   return ()=>tmp.mapAsync(1).then(()=>{
    if(!alive)return
    const a=new Uint32Array(tmp.getMappedRange())
    canvas.dataset.clusters=String(a[0]);canvas.dataset.tris=String(a[1]);canvas.dataset.culled=String(a[2])
   }).catch(()=>{}).finally(()=>{tmp.destroy();sampling=false})
 }
 let oldErr=0
 return {path:'WebGPU / Virtual Mesh',close:drop,paint(v){
  if(!alive)return
  const W=canvas.width,H=canvas.height,m=v.cam
  if(depth?.width!==W||depth?.height!==H){
   depth?.destroy();depth=d.createTexture({format:'depth24plus',size:[W,H],usage:16})
  }
  f.set(m.viewProjMatrix,0);f.set(m.viewMatrix,16);f.set(m.projMatrix,32)
  f.set(m.frustumPlanes,80);f.set(m.eyePos,104);f[107]=m.getProjScale(H);f.set(m.eyePos,108);f[111]=v.error
  u[120]=++frames;f[124]=v.s[3];f[125]=m.near;f[126]=W;f[127]=H
  eye.set(m.viewProjMatrix);eye.set(v.s,16);eye.set(v.sky,20);eye.set(v.tint,24)
  eye.set(v.action,32);eye.set(v.body,36);eye.set(v.touch,40);d.queue.writeBuffer(poses,0,v.poses)
  d.queue.writeBuffer(uniforms,0,rawData);d.queue.writeBuffer(view,0,eye)
  if(v.weather.n)d.queue.writeBuffer(atmosphere,0,v.weather.pool,0,v.weather.n)
  const enc=d.createCommandEncoder()
  const clearpass=enc.beginComputePass();clearpass.setPipeline(reset);clearpass.setBindGroup(0,resetB);clearpass.dispatchWorkgroups(1);clearpass.end()
  const pass=enc.beginComputePass();pass.setPipeline(cut);pass.setBindGroup(0,cutB);pass.setBindGroup(1,hiz);pass.dispatchWorkgroups(Math.ceil(n/64));pass.end()
  const r=enc.beginRenderPass({colorAttachments:[{view:context.getCurrentTexture().createView(),loadOp:'clear',clearValue:[0.02,.13,.24,1],storeOp:'store'}],depthStencilAttachment:{view:depth!.createView(),depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'}})
  r.setPipeline(sky);r.setBindGroup(0,skyB);r.draw(strip(v.s))
  r.setPipeline(grass);r.setBindGroup(0,grassB);r.draw((joints+2)*2*(v.dust<100?meadow/2:meadow))
  if(v.weather.n){ r.setPipeline(ribbon);r.setBindGroup(0,ribbonB);r.draw(v.weather.n/4) }
  r.setPipeline(opaque);r.setBindGroup(0,hullB);r.draw(solid.cursor/5)
  r.setPipeline(build);r.setBindGroup(0,buildB)
  r.setIndexBuffer(loom,'uint32')
  for(let i=0;i<4;i++)if(caps[i])r.drawIndexedIndirect(control,i*20)
  r.setPipeline(light);r.setBindGroup(0,lightB);r.draw((v.dust+COUNT)*6)
  r.setPipeline(grass);r.setBindGroup(0,grassB);r.draw((joints+2)*2*(v.dust<100?nearest/2:nearest),1,(joints+2)*2*meadow)
  r.end()
  const after=(frames%30===1||oldErr!==v.error)?readback(enc):null
  oldErr=v.error
  d.queue.submit([enc.finish()]);after?.()
 }}
 }catch(e){drop();throw e}
}
