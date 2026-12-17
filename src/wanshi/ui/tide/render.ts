import {sow,meadow,nearest,joints} from './sward'
import { COUNT,FIRST,SEATS,type Bloom } from './floret'
import {stitches} from './land'
import {STREAM_BYTES,type Weather} from './weather'
import type { OrbitCamera } from './mesh/math'
import {glaze,columns,narrow,strip} from './glaze'
import license from './mesh/LICENSE.txt?raw'
// Keep the license with the work in both single HTML and normal Vite builds.
export const notice='WebGPU Virtual Mesh · ericflo · Apache 2.0 · https://github.com/ericflo/webgpu-virtual-mesh/tree/563e2b04bdfeeb52ebbcc7da6d061f2a433a4167\nUnmodified camera. Indexed draw arguments in cull_select.wgsl and VGM type binding adapted.\n'+license
export interface View{weather:Weather;cam:OrbitCamera;sky:Float32Array;s:Float32Array;tint:Float32Array;action:Float32Array;sites:Float32Array;body:Float32Array;touch:Float32Array;poses:Float32Array;error:number;dust:number}
export interface Renderer{path:string;paint:(v:View)=>void;close:()=>void}
const hdr='#version 300 es\nprecision highp float;\nprecision highp int;\nuniform vec4 s,sky,tint,action,body,touch;\n'
export function shoreGL(canvas:HTMLCanvasElement,{land,solid}:Bloom):Renderer|undefined {
 const g=canvas.getContext('webgl2',{antialias:false,alpha:false,depth:true,preserveDrawingBuffer:false,powerPreference:'low-power'})
 if(!g)return
 function program(v:string,f:string){
  const gl=g!
  const p=gl.createProgram()!
  for(const [type,code] of [[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]] as const){
   const m=gl.createShader(type)!
   gl.shaderSource(m,hdr+code);gl.compileShader(m)
   if(!gl.getShaderParameter(m,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(m)??'compile')
   gl.attachShader(p,m);gl.deleteShader(m)
  }
  gl.linkProgram(p)
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p)??'link')
  const [pv,s,sky,tint,action,body,touch]=['vp','s','sky','tint','action','body','touch'].map(q=>gl.getUniformLocation(p,q))
  const block=gl.getUniformBlockIndex(p,'PoseBlock')
  if(block!==gl.INVALID_INDEX)gl.uniformBlockBinding(p,block,0)
  return {p,use:(view:View)=>{
   gl.useProgram(p)
   gl.uniform4fv(s,view.s);gl.uniform4fv(sky,view.sky)
   gl.uniform4fv(tint,view.tint)
   gl.uniform4fv(action,view.action);gl.uniform4fv(body,view.body);gl.uniform4fv(touch,view.touch)
   if(pv)gl.uniformMatrix4fv(pv,false,view.cam.viewProjMatrix)
  }}
 }
 const sky=program(glaze('sky',false)+`
  uniform mat4 vp; out vec3 horizon;
  void main(){
   int cols=s.x*10.<s.y*8.?${narrow}:${columns};
   int stride=cols*2+4;
   int r=gl_VertexID/stride;
   int v=clamp(gl_VertexID-r*stride-1,0,cols*2+1);
   vec4 ray=vp*vec4(.0,.0,-11.,1.);
   vec4 land=bendWorld(s.x/s.y,action.y);
   float px=interior(float(v/2)/float(cols),s.x/s.y,land.w);
   vec4 edge=divide(s,ray,px,land);
   float y=lens(float(r+(v&1)),edge);
   vec2 uv=vec2(px,y);
   gl_Position=vec4(uv*vec2(2.,-2.)+vec2(-1.,1.),1.,1.);
   vec3 c=tone(uv,s,sky,tint,body,action,touch,ray);
   vec3 atmosphere=haze(c,vec4(vec3(y)-edge.xyz,edge.w));
   horizon=sunrise(atmosphere,vec2((px-.5)*s.x/s.y,y),edge,land,tint,action.y);
  }`,
  glaze('grain',false)+'in vec3 horizon;out vec4 color;void main(){color=vec4(grain(horizon,gl_FragCoord.xy),1.);}')
 const grass=program(glaze('grass',false)+`
 uniform mat4 vp;
 layout(location=0) in vec4 root;
 layout(location=1) in vec4 form;
 out vec4 pigment;out vec3 spike;
 void main(){
  float f=float(gl_VertexID/2)/${joints}.;
  float side=float(gl_VertexID%2)*2.-1.;
  spike=vec3(side,f,form.w*smoothstep(.91,1.16,root.y)*(1.-smoothstep(1.77,2.39,root.y)));
  vec4 position=rachis(root,form,f,s,tint,action);
  pigment=dew(root,form,f,s,tint,action,sky);
  vec4 p=foothold(vp*vec4(position.xyz,1.),root,form,f,s,action);
  pigment=behind(p,pigment,root,body,s);
  float d=position.w*side*2.*p.w*stalkScale(root,action);
  gl_Position=vec4(p.x+d*s.y/s.x,p.y-d*form.x,0.,p.w);
 }`,glaze('awn',false)+`in vec4 pigment;in vec3 spike;out vec4 color;void main(){
  color=fieldLight(pigment,spike);
 }`)
 const stalk=g.createBuffer(),plants=[g.createVertexArray(),g.createVertexArray()]
 g.bindBuffer(g.ARRAY_BUFFER,stalk);g.bufferData(g.ARRAY_BUFFER,sow(),g.STATIC_DRAW)
 for(let i=0;i<2;i++){
  g.bindVertexArray(plants[i])
  for(let j=0;j<2;j++){
   g.enableVertexAttribArray(j);g.vertexAttribPointer(j,4,g.FLOAT,false,32,i*meadow*32+j*16);g.vertexAttribDivisor(j,1)
  }
 }
 g.bindVertexArray(null)
 function blades(view:View,k:number){
  const gl=g!,n=k?nearest:meadow
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
  grass.use(view);gl.bindVertexArray(plants[k])
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,(joints+1)*2,view.dust<100?n*.5:n)
  gl.bindVertexArray(null);gl.disable(gl.BLEND)
 }
 const common=glaze('land',false)+`
 layout(std140) uniform PoseBlock{vec4 basis[${SEATS*5}];};
 uniform mat4 vp;
 layout(location=0) in vec3 a;
 layout(location=1) in vec4 c;
 layout(location=2) in float w;
 out vec3 ink; out float edge;
 void main(){
  int j=int(abs(w))*4;
  vec4 bx=basis[j],by=basis[j+1],bz=basis[j+2],o=basis[j+3],code=c.bgra;
  vec3 p=world(a,bx,by,bz,o);
  gl_Position=vp*vec4(p,1.);
  gl_Position.z=gl_Position.z*2.-gl_Position.w;
 `
 const opaque=program(common+'ink=rind(a,o,code,tint,action.y);edge=0.;}',
  'in vec3 ink;out vec4 color;void main(){color=vec4(ink,1.);}')
 const silk=program(common+`
  vec3 n=beam(code,bx,by,bz,o,s,vec3(vp[0].x,vp[1].x,vp[2].x)*s.x/s.y,vec3(vp[0].y,vp[1].y,vp[2].y));
  edge=sign(w);
  gl_Position.xy+=n.xy*edge*n.z*2.0*gl_Position.w/s.xy;
  ink=light(a,o,code,n,tint,sky,s);
 }`,
 'in vec3 ink;in float edge;out vec4 color;void main(){vec3 t=ink*exp2(-5.62*edge*edge);color=vec4(t,.916*max(t.r,max(t.g,t.b)));}')
 const emitter=program(glaze('lamp',false)+`
 uniform mat4 vp;
 layout(std140) uniform PoseBlock{vec4 basis[${SEATS*5}];};
 out vec2 q;out float kind;out float opacity;
 void main(){
   int k=gl_VertexID%6;
   q=vec2(float(k==1||k==4||k==5),float(k==2||k==3||k==5))*2.0-1.0;
   int particle=gl_VertexID/6;
   if(particle<${COUNT}){
    int n=particle+${FIRST};
    int j=n*4;
    vec4 o=basis[j+3];
    vec4 center=vp*mote(basis[j],basis[j+1],basis[j+2],o,basis[${SEATS*4}+n]);
    vec2 ray=refractLight(o,s,sky,float(n));
    vec2 xy=center.xy+q*2.0*ray.x*center.w/s.xy;
    gl_Position=vec4(xy,0.,center.w);
    kind=-float(n);opacity=ray.y*(1.-.817*smoothstep(.11,.463,action.y));
    return;
   }
   kind=float(particle-${COUNT});
   vec4 pos=dance(kind,s,sky,body,action,touch,vp*vec4(.0,.0,-11.,1.));
   opacity=pos.w;
   vec2 v=pos.xy+drift(kind,q,sky,pos)*vec2(s.y/s.x,1.);
   gl_Position=vec4(v*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
 }`,glaze('lamp',false)+'in vec2 q;in float kind;in float opacity;out vec4 color;void main(){color=vec4(twinkle(q,kind,opacity,tint),0.);}')
 const breeze=program('layout(location=0) in vec4 pt;out vec4 ink;void main(){gl_Position=vec4(pt.xy,.95,1.);uint c=uint(pt.z);ink=vec4(vec3(c>>16u,(c>>8u)&255u,c&255u)*(pt.w/255.),pt.w);}',
  'in vec4 ink;out vec4 color;void main(){color=ink;}')
 const veil=g.createVertexArray(),stream=g.createBuffer()
 g.bindVertexArray(veil);g.bindBuffer(g.ARRAY_BUFFER,stream);g.bufferData(g.ARRAY_BUFFER,STREAM_BYTES,g.STREAM_DRAW)
 g.enableVertexAttribArray(0);g.vertexAttribPointer(0,4,g.FLOAT,false,16,0)
 g.bindVertexArray(null)
 const buf=g.createBuffer(),rotors=g.createBuffer()
 g.bindBuffer(g.UNIFORM_BUFFER,rotors);g.bufferData(g.UNIFORM_BUFFER,SEATS*80,g.DYNAMIC_DRAW)
 g.bindBufferBase(g.UNIFORM_BUFFER,0,rotors)
 g.bindBuffer(g.ARRAY_BUFFER,buf);g.bufferData(g.ARRAY_BUFFER,(land.cursor+solid.cursor)*4,g.STATIC_DRAW)
 g.bufferSubData(g.ARRAY_BUFFER,0,land.u.subarray(0,land.cursor))
 g.bufferSubData(g.ARRAY_BUFFER,land.cursor*4,solid.u.subarray(0,solid.cursor))
 for(let i=0;i<3;i++)g.enableVertexAttribArray(i)
 g.vertexAttribPointer(0,3,g.FLOAT,false,20,0)
 g.vertexAttribPointer(1,4,g.UNSIGNED_BYTE,true,20,12)
 g.vertexAttribPointer(2,1,g.FLOAT,false,20,16)
 const pattern=g.createBuffer(),threads=new Uint32Array(land.cursor/10*3)
 stitches(threads,threads.length)
 g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,pattern)
 g.bufferData(g.ELEMENT_ARRAY_BUFFER,threads,g.STATIC_DRAW)
 const weave=(first:number,count:number)=>g.drawElements(g.TRIANGLES,count,g.UNSIGNED_INT,first*4)
 const emit=(first:number,count:number)=>g.drawArrays(g.TRIANGLES,first,count)
 let lastN=0
 return {path:'WebGL2',paint(view){
  g.viewport(0,0,canvas.width,canvas.height)
  g.bufferSubData(g.UNIFORM_BUFFER,0,view.poses)
  g.disable(g.DEPTH_TEST)
  sky.use(view);g.drawArrays(g.TRIANGLE_STRIP,0,strip(view.s))
  blades(view,0)
  if(view.weather.n){
   g.enable(g.BLEND);g.blendFunc(g.ONE,g.ONE_MINUS_SRC_ALPHA)
   g.bindVertexArray(veil);g.bindBuffer(g.ARRAY_BUFFER,stream)
   g.bufferSubData(g.ARRAY_BUFFER,0,view.weather.pool,0,view.weather.n)
   g.useProgram(breeze.p);emit(0,view.weather.n/4);g.bindVertexArray(null);g.disable(g.BLEND)
  }
  g.clear(g.DEPTH_BUFFER_BIT);g.enable(g.DEPTH_TEST)
  opaque.use(view);emit(land.cursor/5,solid.cursor/5)
  g.depthMask(false);g.enable(g.BLEND);g.blendFunc(g.ONE,g.ONE_MINUS_SRC_ALPHA)
  silk.use(view)
  const count=land.visible(view.cam,canvas.height,view.error,weave)
  g.disable(g.DEPTH_TEST)
  emitter.use(view);g.drawArrays(g.TRIANGLES,0,(view.dust+COUNT)*6)
  blades(view,1);g.depthMask(true)
  if(count!==lastN){canvas.dataset.tris=String(count);lastN=count}
 },close(){
  g.deleteBuffer(pattern);g.deleteVertexArray(veil);g.deleteBuffer(stream);g.deleteBuffer(buf);g.deleteBuffer(rotors)
  g.deleteBuffer(stalk);for(const item of plants)g.deleteVertexArray(item)
  for(const m of [sky,opaque,emitter,silk,breeze,grass])g.deleteProgram(m.p)
  g.getExtension('WEBGL_lose_context')?.loseContext()
 }}
}
