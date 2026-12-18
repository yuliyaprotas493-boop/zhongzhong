import { mesh3D, MESH3D_DEFORM_LIMIT as deformLimit, type Mesh3D } from '../schema/mesh3d';
import { evalSceneExpr } from './sceneMath';

type Vec = [number,number,number];
export type MeshPose = Readonly<{yaw:number; pitch:number}>;
type MeshFace={vertices:[number,number,number]; color:Vec; normal:Vec};
export type ReadyMesh=Readonly<{view:MeshPose; points:Vec[]; faces:MeshFace[]; buffer:Float32Array; dynamic?:true}>;
const hypot=([x,y,z]:Vec)=>Math.hypot(x,y,z);
const normalize=(v:Vec):Vec=>{const m=hypot(v)||1;return [v[0]/m,v[1]/m,v[2]/m];};
const minus=(u:Vec,v:Vec):Vec=>[u[0]-v[0],u[1]-v[1],u[2]-v[2]];
const cross=(u:Vec,v:Vec):Vec=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
const axis=(a:number)=>a*Math.PI/180;
const light=normalize([-0.48,0.78,0.55]);
const optics={distance:3.35,lens:2.58,near:.5,far:7};
export const defaultMeshView:MeshPose={yaw:29,pitch:17};
export function meshView(yaw:number,pitch:number):MeshPose {
  if(!Number.isFinite(yaw)||!Number.isFinite(pitch))return defaultMeshView;
  return {yaw:((yaw%360)+360)%360,pitch:Math.max(-70,Math.min(70,pitch))};
}
function color(hex:string):Vec{return [1,3,5].map(i => Number.parseInt(hex.slice(i,i+2),16)/255) as Vec;}
function meshFrame(m:Mesh3D){
  const center=[0,1,2].map(i=>(Math.max(...m.vertices.map(v=>v[i]!))+Math.min(...m.vertices.map(v=>v[i]!)))/2) as Vec;
  const translated=m.vertices.map(v=>minus([...v],center));
  const radius=Math.max(...translated.map(hypot));
  return {center,radius};
}
function makeReady(m:Mesh3D,vertices:readonly (readonly number[])[],center:Vec,radius:number,dynamic=false,requireShape=false):ReadyMesh|undefined {
  if(!Number.isFinite(radius)||radius<=0)return;
  const points=vertices.map(v=>minus([...v] as Vec,center).map(x=>x/radius) as Vec);
  const faces:MeshFace[]=[];
  for(const [a,b,c,paint] of m.faces){
    const normal=cross(minus(points[b]!,points[a]!),minus(points[c]!,points[a]!));
    if(requireShape&&hypot(normal)<1e-12)return;
    faces.push({vertices:[a,b,c],color:color(paint),normal:normalize(normal)});
  }
  const buffer=new Float32Array(faces.length*27);
  let off=0;
  for(const f of faces)for(const id of f.vertices){
    buffer.set(points[id]!,off);buffer.set(f.normal,off+3);buffer.set(f.color,off+6);off+=9;
  }
  return {view:m.view?meshView(...m.view):defaultMeshView,points,faces,buffer,...(dynamic?{dynamic:true as const}:{})};
}
export function prepareMesh(value:unknown):ReadyMesh|undefined {
  if(!mesh3D(value))return;
  const {center,radius}=meshFrame(value);
  return makeReady(value,value.vertices,center,radius);
}
/** One fixed frame for the whole range. A deform changes vertex positions,
 * not the fit or camera. Reject any bad vertex/face for the entire trial. */
export function prepareMeshTrial(value:unknown){
  if(!mesh3D(value)||!value.deform)return;
  const {center,radius}=meshFrame(value), {control,offset}=value.deform;
  const cap=radius*deformLimit.displacement, fit=radius+cap;
  const base=makeReady(value,value.vertices,center,fit,true);
  if(!base)return;
  const vars={x:0,y:0,z:0,p:control[1]};
  return {base, sample(amount:number):ReadyMesh|undefined {
    if(!Number.isFinite(amount)||amount<control[2]||amount>control[3])return;
    const work={remaining:deformLimit.work,strict:true}, changed:Vec[]=[];
    vars.p=amount;
    for(const [x,y,z] of value.vertices){
      vars.x=x;vars.y=y;vars.z=z;
      const equations=offset.map(e=>e===0?0:evalSceneExpr(e,vars,0,work));
      if(equations.some(n=>n===null)||work.remaining<0)return;
      const [dx,dy,dz]=equations as Vec;
      if(Math.hypot(dx,dy,dz)>cap+1e-10)return;
      changed.push([x+dx,y+dy,z+dz]);
    }
    return makeReady(value,changed,center,fit,true,true);
  }};
}
const rotate=([x,y,z]:Vec,[sy,cy]:[number,number],[sp,cp]:[number,number]):Vec=>{
  const rz=sy*x+cy*z;
  return [cy*x-sy*z,cp*y-sp*rz,sp*y+cp*rz];
};
const pair=(d:number):[number,number]=>[Math.sin(axis(d)),Math.cos(axis(d))];
/** A static SVG/2D fallback from the same coordinates. Its painter-sort is
 * not the live viewer's authoritative occlusion. No scene assets are fetched. */
export function meshPoster(m:ReadyMesh, view:MeshPose, aspect=1.25){
  const yaw=pair(view.yaw),pitch=pair(view.pitch), projected=m.points.map(p=>{
    const [x,y,z]=rotate(p,yaw,pitch);
    const d=optics.distance-z;
    return [50+(50*optics.lens*x)/(d*aspect),40-(40*optics.lens*y)/d,d] as Vec;
  });
  return m.faces.map((face,index)=>{
    const p=face.vertices.map(i=>projected[i]!);
    const shade=Math.max(.56,.58+.42*Math.abs(face.normal[0]*light[0]+face.normal[1]*light[1]+face.normal[2]*light[2]));
    const swatch='#'+face.color.map(n=>Math.min(255,Math.round(n*shade*255)).toString(16).padStart(2,'0')).join('');
    return {index,depth:p.reduce((n,v)=>n+v[2],0),points:p.map(v=>v.slice(0,2).map(n=>n.toFixed(2)).join(',')).join(' '),swatch};
  }).sort((a,b)=>b.depth-a.depth||a.index-b.index);
}
const vertex=String.raw`
attribute vec3 aPoint;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform vec2 uYaw;
uniform vec2 uPitch;
uniform float uAspect;
varying vec3 vNormal;
varying vec3 vColor;
void main(){
  float rz = uYaw.x*aPoint.x+uYaw.y*aPoint.z;
  float x = uYaw.y*aPoint.x-uYaw.x*aPoint.z;
  float y = uPitch.y*aPoint.y-uPitch.x*rz;
  float z = uPitch.x*aPoint.y+uPitch.y*rz;
  float d=${optics.distance}-z;
  const float n=${optics.near}, f=${optics.far}.0, focal=${optics.lens};
  gl_Position=vec4(x*focal/uAspect,y*focal,d*(f+n)/(f-n)-(2.0*f*n)/(f-n),d);
  vNormal=aNormal;vColor=aColor;
}`;
const fragment=String.raw`
precision mediump float;
varying vec3 vNormal;
varying vec3 vColor;
void main(){
  vec3 n=normalize(vNormal);
  float a=abs(dot(n, vec3(${light[0].toFixed(5)},${light[1].toFixed(5)},${light[2].toFixed(5)})));
  vec3 shade=vec3(0.62,0.64,0.68)+vec3(0.38,0.35,0.30)*a;
  gl_FragColor=vec4(vColor*shade,1.0);
}`;
export type MeshPainter={paint(mesh:ReadyMesh,pose:MeshPose):boolean;dispose():void};
const inUse=new Set<HTMLCanvasElement>();
/** Keep GPU ownership at the primitive. Large feeds don't open one context per
 * message; rest/ordinary 2D scenes have no active GPU state. */
export function startMeshPainter(canvas:HTMLCanvasElement):MeshPainter|undefined {
  if(inUse.size>=2 || inUse.has(canvas))return;
  const gl=canvas.getContext('webgl',{alpha:true,depth:true,antialias:true,
    stencil:false,powerPreference:'low-power',premultipliedAlpha:true,preserveDrawingBuffer:false});
  if(!gl)return;
  const ownedShaders:WebGLShader[]=[];
  let program:WebGLProgram|null=null, buffer:WebGLBuffer|null=null, dead=false;
  const stop=()=>{
    if(dead)return;
    dead=true;for(const s of ownedShaders)gl.deleteShader(s);
    if(buffer)gl.deleteBuffer(buffer);
    if(program)gl.deleteProgram(program);
    inUse.delete(canvas);
    // This canvas belongs only to this painter. A later lease has a new canvas node.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  try{
    const shader=(kind:number,source:string)=>{
      const h=gl.createShader(kind);
      if(!h)throw Error('mesh shader allocation');
      ownedShaders.push(h);gl.shaderSource(h,source);gl.compileShader(h);
      if(!gl.getShaderParameter(h,gl.COMPILE_STATUS))throw Error('mesh shader compilation');
      return h;
    };
    program=gl.createProgram();buffer=gl.createBuffer();
    if(!program||!buffer)throw Error('mesh allocation');
    gl.attachShader(program,shader(gl.VERTEX_SHADER,vertex));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fragment));
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('mesh shader link');
    gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    for(const [i,name] of ['aPoint','aNormal','aColor'].entries()){
      const loc=gl.getAttribLocation(program,name);
      if(loc<0)throw Error('mesh layout');
      gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,3,gl.FLOAT,false,36,i*12);
    }
    const uYaw=gl.getUniformLocation(program,'uYaw'),uPitch=gl.getUniformLocation(program,'uPitch'),uAspect=gl.getUniformLocation(program,'uAspect');
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.clearColor(0,0,0,0);
    inUse.add(canvas);
    let cached:ReadyMesh|undefined;
    return {dispose:stop,paint(mesh,pose){
      if(dead||gl.isContextLost())return false;
      const { width:w,height:h }=canvas.getBoundingClientRect();
      if(w<1||h<1)return false;
      const dpr=Math.min(window.devicePixelRatio||1,1.6,768/Math.max(w,h));
      const ww=Math.max(1,Math.round(w*dpr)), hh=Math.max(1,Math.round(h*dpr));
      if(canvas.width!==ww||canvas.height!==hh){canvas.width=ww;canvas.height=hh;}
      if(cached!==mesh){gl.bufferData(gl.ARRAY_BUFFER,mesh.buffer,mesh.dynamic?gl.DYNAMIC_DRAW:gl.STATIC_DRAW);cached=mesh;}
      gl.viewport(0,0,ww,hh);gl.uniform2f(uYaw,...pair(pose.yaw));gl.uniform2f(uPitch,...pair(pose.pitch));gl.uniform1f(uAspect,ww/hh);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.drawArrays(gl.TRIANGLES,0,mesh.faces.length*3);
      return true;
    }};
  }catch{stop();return;}
}
