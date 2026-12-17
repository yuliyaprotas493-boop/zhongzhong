import {geomVertex,opaqueFragment,glassFragment,scopeVertex,scopeFragment,farBlurFragment} from './shaders.mjs';

// This module owns only the view. Neither reading progress, narration nor
// persistence: it cannot start or end audio, and accepts no model-authored JS.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const lerp=(x,y,t)=>x+(y-x)*t;
const v=(a,b,t)=>a.map((x,i)=>lerp(x,b[i],t));
const madd=(a,b,c)=>a.map((e,i)=>e+b[i]*c);
const sub=(a,b)=>madd(a,b,-1);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit=a=>{const r=Math.hypot(...a)||1;return a.map(x=>x/r);};
const ease=x=>x*x*(3-2*x);
const I=new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
function mul(a,b,into){
 for(let c=0;c<4;c++){
   const k=c*4;
   for(let r=0;r<4;r++)into[k+r]=a[r]*b[k]+a[4+r]*b[k+1]+a[8+r]*b[k+2]+a[12+r]*b[k+3];
 }
 return into;
}
const base64Bytes=data=>Uint8Array.from(atob(data),c=>c.charCodeAt(0));
export async function decodeStageAsset(packed, signal){
  signal?.throwIfAborted();
  const gzip=base64Bytes(packed.mesh), result=new Blob([gzip]).stream().pipeThrough(new DecompressionStream('gzip'),{signal});
  const buffer=await new Response(result).arrayBuffer();
  signal?.throwIfAborted();
  const lutBytes=base64Bytes(packed.look);
  const m=packed.shape;
  if(buffer.byteLength!==m.length || lutBytes.length!==m.lutSize**3*3 || m.rigNames.length>31)throw new Error('Incomplete 3-D transfer');
  return {buffer,lutBytes,meta:m};
}

export class StageNotAvailable extends Error{
  constructor(message){super(message);this.name='StageNotAvailable';}
}
export function supportsRainView(canvas){
  return !!canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,premultipliedAlpha:false,powerPreference:'low-power',preserveDrawingBuffer:false,desynchronized:false});
}
export function mountRain(canvas, source, hooks={}){
  if(!supportsRainView(canvas))throw new StageNotAvailable('此设备无法开启三维画面');
  const gl=canvas.getContext('webgl2');
  const {meta,buffer,lutBytes}=source;
  const deletes=[];
  let disposed=false,frame=0,visible=true,cameraDirty=true,measured=false,cleanupEvents=()=>{};
  let targets, keepDraw=false;
  let inflight=null, submittedAt=0;
  function resource(deleteFn,obj){
    if(!obj)throw new StageNotAvailable('设备无法分配画面资源');
    deletes.push(()=>deleteFn.call(gl,obj));return obj;
  }
  function shader(type,text){
    const s=gl.createShader(type);
    if(!s)throw new StageNotAvailable('设备无法加载光影');
    gl.shaderSource(s,text);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){
      const log=gl.getShaderInfoLog(s);gl.deleteShader(s);throw new StageNotAvailable('光影初始化失败: '+log);
    }
    return s;
  }
  function program(vert,frag){
    const p=resource(gl.deleteProgram,gl.createProgram());
    const a=shader(gl.VERTEX_SHADER,vert);
    try{
      const b=shader(gl.FRAGMENT_SHADER,frag);
      gl.attachShader(p,a);gl.attachShader(p,b);gl.linkProgram(p);gl.deleteShader(b);
    }finally{gl.deleteShader(a);}
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new StageNotAvailable('光影连接失败: '+gl.getProgramInfoLog(p));
    const cache=new Map();
    return {p,loc(name){if(!cache.has(name))cache.set(name,gl.getUniformLocation(p,name));return cache.get(name);}};
  }
  let off=0;
  function geometry(m){
    const va=resource(gl.deleteVertexArray,gl.createVertexArray());
    gl.bindVertexArray(va);
    const attrib=resource(gl.deleteBuffer,gl.createBuffer());
    gl.bindBuffer(gl.ARRAY_BUFFER,attrib);
    gl.bufferData(gl.ARRAY_BUFFER,new Uint8Array(buffer,off,m.vertices*20),gl.STATIC_DRAW);
    off+=m.vertices*20;
    const idx=resource(gl.deleteBuffer,gl.createBuffer());
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint8Array(buffer,off,m.indices*m.indexBytes),gl.STATIC_DRAW);
    off+=m.indices*m.indexBytes;
    for (const [i,count,t,norm,s] of [[0,3,gl.UNSIGNED_SHORT,true,0],[1,3,gl.BYTE,true,6],[2,3,gl.UNSIGNED_BYTE,true,10],[3,2,gl.UNSIGNED_SHORT,true,14]]){
      gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,count,t,norm,20,s);
    }
    for(const [i,s] of [[4,9],[5,13]]){gl.enableVertexAttribArray(i);gl.vertexAttribIPointer(i,1,gl.UNSIGNED_BYTE,20,s);}
    gl.bindVertexArray(null);
    return {va,m,word:m.indexBytes===2?gl.UNSIGNED_SHORT:gl.UNSIGNED_INT};
  }
  const pointerMap=new Map(), e=new AbortController();
  function dispose(){
    if(disposed)return;
    disposed=true;cancelAnimationFrame(frame);frame=0;
    e.abort();cleanupEvents();
    if(inflight){gl.deleteSync(inflight);inflight=null;}
    if(targets)freeTargets(targets);
    for(const id of pointerMap.keys())if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
    pointerMap.clear();deletes.reverse().forEach(f=>f());
    if(!gl.isContextLost())gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  let shapeProgram,dropProgram,lensProgram,blurProgram,plant,rain,screen,look;
  try{
    shapeProgram=program(geomVertex,opaqueFragment);
    dropProgram=program(geomVertex,glassFragment);
    lensProgram=program(scopeVertex,scopeFragment);
    blurProgram=program(scopeVertex,farBlurFragment);
    plant=geometry(meta.main);rain=geometry(meta.water);
    if(off!==buffer.byteLength)throw new StageNotAvailable('三维数据不完整');
    screen=resource(gl.deleteVertexArray,gl.createVertexArray());
    look=resource(gl.deleteTexture,gl.createTexture());gl.bindTexture(gl.TEXTURE_3D,look);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    gl.texImage3D(gl.TEXTURE_3D,0,gl.RGB8,meta.lutSize,meta.lutSize,meta.lutSize,0,gl.RGB,gl.UNSIGNED_BYTE,lutBytes);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(gl.TEXTURE_3D,p,gl.CLAMP_TO_EDGE);
    gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.disable(gl.DITHER);
  }catch(err){dispose();throw err;}
  const planes={near:.020,far:6.4};
  const lights=meta.light;
  const lamps=new Float32Array(lights.flatMap(o=>[...o.at,o.size]));
  const energy=new Float32Array(lights.flatMap(o=>[...o.color,o.power]));
  const pa=new Float32Array(16), va=new Float32Array(16), vp=new Float32Array(16);
  const movement=new Float32Array(16*32);
  for(let i=0;i<32;i++)movement.set(I,i*16);
  const rest=new Float32Array(movement);
  const poses=meta.rigPoses,rigCount=meta.rigNames.length;
  const dropRig=rigCount;
  const target={x:0,y:0,amount:1,detail:0};
  const view={...target};let clock=0,lastTS=0,lastPaint=-1000,wx=0,wy=0,retreat=false;
  let gesture={moved:false,multi:false,time:0,dist:0,x:0,y:0};
  const state={frames:0,draws:0,uiEvents:0,msAverage:0,pixelArea:0,quality:1,reduced:false,disposal:false,coalesced:0};
  // GPU service time is opportunistically measured; never stall a frame to
  // request a readback. RAF intervals drive the portable quality fallback.
  const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let q=null, queryPending=false,slowFrames=0,lastQuery=0,cool=0;
  if(ext){q=resource(gl.deleteQuery,gl.createQuery());}
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let reduced=motion.matches, dynamic=hooks.ambientMotion!==false;state.reduced=reduced;
  const resize=new ResizeObserver(()=>{cameraDirty=true;wake();});resize.observe(canvas);
  const iv=new IntersectionObserver(entries=>{
    visible=entries.some(k=>k.isIntersecting);
    due();
  });iv.observe(canvas);
  cleanupEvents=()=>{resize.disconnect();iv.disconnect();state.disposal=true;};

  function listen(el,name,fn,opts={}){el.addEventListener(name,fn,{...opts,signal:e.signal});}
  function want(){return !disposed && visible && !document.hidden;}
  function needMotion(){return !reduced&&dynamic;}
  function due(){if(want()){cameraDirty=true;wake();}else{cancelAnimationFrame(frame);frame=0;lastTS=0;}}
  listen(document,'visibilitychange',due);
  listen(window,'pageshow',due);
  listen(window,'pagehide',()=>{cancelAnimationFrame(frame);frame=0;lastTS=0;});
  listen(motion,'change',ev=>{reduced=ev.matches;state.reduced=reduced;cameraDirty=true;wake();});
  listen(canvas,'webglcontextlost',ev=>{
    ev.preventDefault();
    if(!disposed){dispose();hooks.onError?.(new StageNotAvailable('画面暂停：设备回收了三维资源'));}
  });
  function freeTargets(t){
    if(!t)return;
    for(const f of [t.opaque,t.final,...(t.farTargets||[])])gl.deleteFramebuffer(f);
    for(const o of [t.first,t.second,t.z,t.farDepth,...(t.farColors||[])])gl.deleteTexture(o);
  }
  function targetTex(w,h,depth){
    const t=gl.createTexture();
    if(!t)throw new StageNotAvailable('画面内存不足');
    gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,depth?gl.NEAREST:gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,depth?gl.NEAREST:gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    if(depth)gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH_COMPONENT24,w,h,0,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    return t;
  }
  function quality(){
    const cell=canvas.getBoundingClientRect();
    const w=Math.max(1,Math.round(cell.width)),h=Math.max(1,Math.round(cell.height));
    const budget=hooks.maxPixels??570000;
    const css=Math.min(devicePixelRatio||1,1.75,Math.sqrt(budget/(w*h)))*state.quality;
    const tw=Math.max(2,Math.round(w*css)),th=Math.max(2,Math.round(h*css));
    return [tw,th];
  }
  function size(force=false){
    const [w,h]=quality();
    if(targets?.w===w&&targets?.h===h)return;
    if(targets)freeTargets(targets);
    // Install incrementally so error recovery also releases partially created FBO/texture targets.
    targets={w,h};canvas.width=w;canvas.height=h;
    targets.first=targetTex(w,h,false);targets.second=targetTex(w,h,false);targets.z=targetTex(w,h,true);
    targets.opaque=gl.createFramebuffer();targets.final=gl.createFramebuffer();
    for(const [f,t] of [[targets.opaque,targets.first],[targets.final,targets.second]]){
      gl.bindFramebuffer(gl.FRAMEBUFFER,f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,targets.z,0);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new StageNotAvailable('设备不支持所需的景深缓冲');
    }
    // Low-resolution optics pass renders original distant 3D geometry, not a panorama.
    const fw=targets.fw=Math.max(1,Math.floor(w*.56)),fh=targets.fh=Math.max(1,Math.floor(h*.56));
    targets.farColors=[];targets.farTargets=[];
    targets.farDepth=targetTex(fw,fh,true);
    for(let i=0;i<3;i++){
      const t=targetTex(fw,fh,false), f=gl.createFramebuffer();
      targets.farColors.push(t);targets.farTargets.push(f);
      gl.bindFramebuffer(gl.FRAMEBUFFER,f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);
      if(i===0)gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,targets.farDepth,0);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new StageNotAvailable('设备不支持远景光学缓冲');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);state.pixelArea=w*h;
  }
  function setMatrices(w,h){
    const [hero,macro]=meta.camera,s=ease(view.detail);
    const initEye=v(hero.at,macro.at,s), initDir=unit(v(hero.dir,macro.dir,s));
    const focusPt=v(hero.focus,macro.focus,s);
    const steer=initEye.map((k,i)=>k+initDir[i]*.62);
    const right=unit(cross(initDir,[0,0,1])), up=unit(cross(right,initDir));
    const st=madd(steer,right,view.x*.13);
    let eye=madd(madd(initEye,right,view.x*.104),up,view.y*.086);
    eye=madd(eye,initDir,(view.amount-1)*.115);
    const forward=unit(sub(madd(st,up,view.y*.1),eye));
    const side=unit(cross(forward,[0,0,1])), high=unit(cross(side,forward));
    const cx=side, cy=high, cz=forward.map(x=>-x);
    va.set([cx[0],cy[0],cz[0],0,cx[1],cy[1],cz[1],0,cx[2],cy[2],cz[2],0,-dot(cx,eye),-dot(cy,eye),-dot(cz,eye),1]);
    const zz=w/h;
    const fl=lerp(hero.lf,macro.lf,s)*(1.-s*.073*(1.-clamp((zz-.47)/.34,0,1)));
    const sn=lerp(hero.sensor,macro.sensor,s);
    // Preserve the portrait composition no matter the desktop or mobile viewport.
    const cardAspect=lerp(.6207,.925,s);
    const fx=2*fl/sn*Math.min(1,cardAspect/zz), fy=fx*zz;
    const near=planes.near,far=planes.far;
    pa.set([fx,0,0,0, 0,fy,0,0, 0,0,(near+far)/(near-far),-1, 0,0,2*near*far/(near-far),0]);
    mul(pa,va,vp);
    let focus=Math.max(.13,dot(sub(focusPt,eye),forward));
    const fs=lerp(hero.fstop,macro.fstop,s);
    const blur=.47 * (fl/1000)/(fs* Math.max(.04,focus-fl/1000)) *fx*w*.5;
    return {eye,side,high,focus,blur,fx,fy};
  }
  function setMovement(now){
    const keep=29/18;
    if(reduced || !dynamic){movement.set(rest);return;}
    // Original action curves from Blender rather than a screen wobble;
    // reflected time gives a quiet periodic wind, not a pop at the loop seam.
    const duration=(poses.length-1)/meta.rigFPS;
    const windClock=(now+keep)%(2*duration);
    const t=(duration-Math.abs(duration-windClock))*meta.rigFPS;
    const i=Math.min(poses.length-2,Math.floor(t)), k=t-i;
    const play=(now+.48)*meta.rigFPS;
    const dropIndex=clamp(Math.floor(play),0,poses.length-2),dropFrac=clamp(play-dropIndex,0,1);
    for(let r=0;r<rigCount;r++){
      const b=r+1, a=b===dropRig?poses[dropIndex][r]:poses[i][r];
      const w=b===dropRig?poses[dropIndex+1][r]:poses[i+1][r];
      const f=b===dropRig?dropFrac:k;
      for(let j=0;j<16;j++)movement[b*16+j]=lerp(a[j],w[j],f);
    }
  }
  function tex2(p,n,t,i=0){
    gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(p.loc(n),i);
  }
  function drawMesh(p,o,viewData,count=o.m.indices,start=0){
    gl.useProgram(p.p);gl.bindVertexArray(o.va);
    gl.uniformMatrix4fv(p.loc('uViewProjection'),false,vp);
    gl.uniformMatrix4fv(p.loc('uMovement[0]'),false,movement);
    gl.uniform3fv(p.loc('uBoundsMin'),o.m.bounds[0]);gl.uniform3fv(p.loc('uBoundsMax'),o.m.bounds[1]);
    gl.uniform3fv(p.loc('uEye'),viewData.eye);
    gl.uniform4fv(p.loc('uLights[0]'),lamps);gl.uniform4fv(p.loc('uRadiance[0]'),energy);
    gl.drawElements(gl.TRIANGLES,count,o.word,start*o.m.indexBytes);state.draws++;
  }
  function render(ts){
    if(!targets||cameraDirty)size();
    const {w,h,first,second,z,opaque,final}=targets;
    const viewData=setMatrices(w,h);
    setMovement(clock);
    const {fw,fh,farTargets,farColors}=targets;
    const fKey=[view.x,view.y,view.amount,view.detail,viewData.fx,viewData.focus].map(v=>Math.round(v*6000)).join('/');
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LESS);gl.depthMask(true);
    if(targets.key!==fKey){
      gl.viewport(0,0,fw,fh);gl.bindFramebuffer(gl.FRAMEBUFFER,farTargets[0]);
      gl.clearColor(.177,.214,.182,1.);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      if(plant.m.farIndices)drawMesh(shapeProgram,plant,viewData,plant.m.farIndices,plant.m.closeIndices);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(blurProgram.p);gl.bindVertexArray(screen);
      const iris=clamp(viewData.blur*(1.-viewData.focus/2.25)*fw/w/3.5,.92,5.2);
      for(let i=0;i<2;i++){
        gl.bindFramebuffer(gl.FRAMEBUFFER,farTargets[i+1]);
        tex2(blurProgram,'uColor',farColors[i],0);
        gl.uniform2f(blurProgram.loc('uStep'),i?0:iris/fw,i?iris/fh:0);
        gl.uniform1f(blurProgram.loc('uAir'),i?.15:0.);
        gl.drawArrays(gl.TRIANGLES,0,3);state.draws++;
      }
      targets.key=fKey;
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,farTargets[2]);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,opaque);
    gl.blitFramebuffer(0,0,fw,fh,0,0,w,h,gl.COLOR_BUFFER_BIT,gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER,opaque);gl.viewport(0,0,w,h);
    gl.enable(gl.DEPTH_TEST);gl.clear(gl.DEPTH_BUFFER_BIT);
    drawMesh(shapeProgram,plant,viewData,plant.m.closeIndices??plant.m.indices);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,opaque);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,final);
    gl.blitFramebuffer(0,0,w,h,0,0,w,h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER,final);
    const pp=dropProgram;
    gl.useProgram(pp.p);tex2(pp,'uOpaqueColor',first,0);
    gl.uniform2f(pp.loc('uSize'),w,h);
    gl.uniform3fv(pp.loc('uRight'),viewData.side);gl.uniform3fv(pp.loc('uUp'),viewData.high);
    gl.uniform1f(pp.loc('uFieldScale'),viewData.fx*.55);
    drawMesh(pp,rain,viewData);

    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.useProgram(lensProgram.p);gl.bindVertexArray(screen);
    tex2(lensProgram,'uScene',second,0);tex2(lensProgram,'uDepth',z,1);
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_3D,look);gl.uniform1i(lensProgram.loc('uAgx'),2);
    gl.uniform2f(lensProgram.loc('uSize'),w,h);gl.uniform1f(lensProgram.loc('uFocus'),viewData.focus);
    gl.uniform1f(lensProgram.loc('uNear'),planes.near);gl.uniform1f(lensProgram.loc('uFar'),planes.far);
    gl.uniform1f(lensProgram.loc('uBlur'),viewData.blur);gl.uniform1f(lensProgram.loc('uBlurLimit'),22.);
    gl.uniform1f(lensProgram.loc('uLutSize'),meta.lutSize);
    gl.drawArrays(gl.TRIANGLES,0,3);state.draws++;state.frames++;
    if(!measured){
      const err=gl.getError();
      if(err!==gl.NO_ERROR)throw new StageNotAvailable('三维画面错误：'+err);
      measured=true;hooks.onReady?.();
    }
  }
  function gpuCanAccept(ts){
    if(!inflight)return true;
    // Do not queue a succession of already-obsolete poses behind a weak GPU.
    // View/gesture state still follows the finger; the next feasible frame
    // takes the latest state. No gl.finish, readback, or wait on the UI thread.
    const check=gl.clientWaitSync(inflight,0,0);
    if(check===gl.TIMEOUT_EXPIRED){state.coalesced++;return false;}
    gl.deleteSync(inflight);inflight=null;
    return true;
  }
  function lowerQuality(ts){
    if(slowFrames<=11 || ts<=cool || state.quality<=.58 || hooks.fixedQuality)return;
    state.quality=Math.max(.58,state.quality*.83);slowFrames=0;cool=ts+2400;
    cameraDirty=true;
  }
  function awake(ts, dt){
    const settle=function(){
      let farther=false;
      for(const k of ['x','y','amount','detail']){
        const gap=target[k]-view[k];
        farther||=Math.abs(gap)>1e-5;
        view[k]=Math.abs(gap)<1e-5||reduced?target[k]:view[k]+gap*(1-Math.exp(-dt*(pointerMap.size?50:k==='detail'?6.:12.)));
      }
      return farther;
    };
    if(retreat && !pointerMap.size){let f=Math.exp(-dt*8.7);target.x=clamp(target.x+wx*dt,-.94,.94);target.y=clamp(target.y+wy*dt,-.88,.88);wx*=f;wy*=f;retreat=Math.abs(wx)+Math.abs(wy)>0.007;}
    const moves=settle(), after=ts-lastPaint, anim=needMotion();
    if(anim)clock+=dt;
    const limit=pointerMap.size||moves?16.:31.8;
    if((cameraDirty||moves||anim||keepDraw)&&(after>=limit||lastPaint<0)){
      if(!gpuCanAccept(ts)){
        if(ts-submittedAt>46)slowFrames++;
        lowerQuality(ts);
        keepDraw=true;frame=requestAnimationFrame(tick);
        return;
      }
      if(queryPending&&gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE)){
        const gpu=!gl.getParameter(ext.GPU_DISJOINT_EXT);
        if(gpu)state.gpuMs=Number(gl.getQueryParameter(q,gl.QUERY_RESULT))/1e6;
        queryPending=false;
      }
      const sample=Boolean(ext&&q&&!queryPending&&(ts-lastQuery>380));
      if(sample)gl.beginQuery(ext.TIME_ELAPSED_EXT,q);
      const start=performance.now();
      try{render(ts);}finally{if(sample){gl.endQuery(ext.TIME_ELAPSED_EXT);queryPending=true;lastQuery=ts;}}
      const submit=performance.now()-start;
      inflight=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);submittedAt=ts;
      if(inflight)gl.flush();
      state.msAverage=state.msAverage?(.94*state.msAverage+.06*submit):submit;
      state.lastInterval=after;state.lastCPU=submit;
      if(after>52&&after<320){slowFrames++;}
      else if(after<43)slowFrames=Math.max(0,slowFrames-1);
      keepDraw=false;cameraDirty=false;lastPaint=ts;
      lowerQuality(ts);
    }
    if(want()&&(anim||moves||retreat||keepDraw||cameraDirty))frame=requestAnimationFrame(tick);
  }
  function tick(ts){
    frame=0;
    if(!want())return;
    const dt=lastTS?clamp((ts-lastTS)/1000,.001,.09):.016;lastTS=ts;
    try{awake(ts,dt);}catch(err){
      dispose();hooks.onError?.(err);
    }
  }
  function wake(){if(!frame&&want())frame=requestAnimationFrame(tick);}
  const sendCamera=()=>{
    const c=Math.abs(target.x)+Math.abs(target.y)+Math.abs(target.amount-1)+Math.abs(target.detail);
    hooks.onViewChange?.(c>.006);
  };
  const touchP=()=>[...pointerMap.values()];
  listen(canvas,'pointerdown',ev=>{
    if(ev.pointerType==='mouse'&&ev.button!==0||pointerMap.size>=2)return;
    if(pointerMap.size===0)gesture={moved:false,multi:false,time:performance.now(),x:ev.clientX,y:ev.clientY,dist:0};
    pointerMap.set(ev.pointerId,{x:ev.clientX,y:ev.clientY,t:performance.now()});
    canvas.setPointerCapture(ev.pointerId);retreat=false;wx=wy=0;
    state.uiEvents++;
    if(pointerMap.size===2){
      gesture.multi=true;
      const [a,b]=touchP();gesture.dist=Math.hypot(a.x-b.x,a.y-b.y);
    }
  });
  listen(canvas,'pointermove',ev=>{
    const prior=pointerMap.get(ev.pointerId);
    if(!prior)return;
    const now=performance.now();const dd=(now-prior.t);
    const dx=ev.clientX-prior.x,dy=ev.clientY-prior.y;
    pointerMap.set(ev.pointerId,{x:ev.clientX,y:ev.clientY,t:now});
    const min=Math.max(180,Math.min(canvas.clientHeight,canvas.clientWidth));
    if(pointerMap.size===2){
      const [a,b]=touchP();const d=Math.hypot(a.x-b.x,a.y-b.y);
      if(d>8&&gesture.dist>8)target.amount=clamp(target.amount*(d/gesture.dist),.89,1.69);
      gesture.dist=d;gesture.moved=true;
    }else{
      if(!gesture.moved&&Math.hypot(ev.clientX-gesture.x,ev.clientY-gesture.y)<5.5)return;
      gesture.moved=true;
      const ux=-dx/min*2.40,uy=dy/min*2.02;
      target.x=clamp(target.x+ux,-.94,.94);target.y=clamp(target.y+uy,-.88,.88);
      if(dd>2&&dd<90){wx=.62*wx+.38*clamp(ux*1000/dd,-2.2,2.2);wy=.62*wy+.38*clamp(uy*1000/dd,-2.,2.);}
    }
    sendCamera();wake();
  });
  function end(ev, cancelled){
    if(!pointerMap.has(ev.pointerId))return;
    const last=pointerMap.get(ev.pointerId);pointerMap.delete(ev.pointerId);
    if(pointerMap.size===0){
      if(!cancelled&&!gesture.multi&&!gesture.moved&&Math.hypot(ev.clientX-gesture.x,ev.clientY-gesture.y)<7.)hooks.onTap?.();
      else if(!cancelled&&!reduced&&!gesture.multi&&performance.now()-last.t<110)retreat=true;
    }
    wake();
  }
  listen(canvas,'pointerup',ev=>end(ev,false));
  listen(canvas,'pointercancel',ev=>end(ev,true));
  listen(canvas,'lostpointercapture',ev=>end(ev,true));
  listen(canvas,'wheel',ev=>{
    if(ev.ctrlKey||ev.metaKey)return;
    ev.preventDefault();target.amount=clamp(target.amount*Math.exp(-ev.deltaY*.0014),.89,1.69);sendCamera();wake();
  },{passive:false});
  const control={
    reset(){Object.assign(target,{x:0,y:0,amount:1,detail:0});retreat=false;sendCamera();wake();},
    inspect(){target.detail=target.detail>.5?0:1;target.amount=1;target.x=target.y=0;retreat=false;sendCamera();wake();return target.detail>.5;},
    zoom(step){target.amount=clamp(target.amount*Math.exp(step*.11),.89,1.69);sendCamera();wake();},
    setAmbientMotion(value){dynamic=!!value;cameraDirty=true;wake();},
    dispose,
    // Diagnostics stay outside user controls and can instrument integrated runs.
    probe(){return {...state,clock,view:{...view},target:{...target},canvas:[canvas.width,canvas.height]};},
  };
  wake();
  return control;
}
