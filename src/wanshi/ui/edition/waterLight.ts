import { WaterSurface } from './waterSurface'

type Pen = CanvasRenderingContext2D
export type Tonality = { paper:string; tint:string; night:boolean }

function randomSeries(seed:number) {
  return () => { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296 }
}

function paintShore(ctx:Pen, w:number, h:number, level:number, style:Tonality) {
  const rand=randomSeries(1905)
  const {paper,tint,night}=style
  const light=night?'#ecdbb4':'#fff4ce'
  const far=night?'#a6c0d2':'#406681'
  const near=night?'#0c202f':'#244b61'
  const glowX=w*.62,glowY=level-h*.095

  // Transparent mist skins need an opaque underpainting on alpha:false.
  ctx.fillStyle=night?'#1c1d20':'#fffdf8';ctx.fillRect(0,0,w,h)
  ctx.fillStyle=paper;ctx.fillRect(0,0,w,h)
  const sky=ctx.createLinearGradient(0,0,0,level)
  sky.addColorStop(0,paper);sky.addColorStop(.84,tint);sky.addColorStop(1,light)
  ctx.globalAlpha=night?.55:.46
  ctx.fillStyle=sky;ctx.fillRect(0,0,w,level)
  const bloom=ctx.createRadialGradient(glowX,glowY,0,glowX,glowY,h*.72)
  bloom.addColorStop(0,night?'#f7ddad88':'#fff3d7')
  bloom.addColorStop(.35,night?'#e9cc9c32':'#fff4de9a')
  bloom.addColorStop(1,'#f8deba00')
  ctx.globalAlpha=1;ctx.fillStyle=bloom;ctx.fillRect(0,0,w,level)
  ctx.beginPath();ctx.arc(glowX,glowY,h*.046,0,2*Math.PI)
  ctx.fillStyle=night?'#fff0c9':'#fffcf3';ctx.fill()

  // Several translucent ridges cut from the same strip of paper. More
  // relief on the right leaves a cloud of clear space under the type.
  for(let n=0;n<5;n++){
    const ridge=new Float32Array(w)
    for(let spacing=w/3;spacing>=2;spacing/=2.15){
      let a=rand()-.5,b=rand()-.5,prev=0
      const strength=(spacing/w)**.73
      for(let i=0;i<w;i++){
        const f=i/spacing
        if(f>=prev+1){prev++;a=b;b=rand()-.5}
        ridge[i]+=strength*(a+(b-a)*(f-prev))
      }
    }
    ctx.beginPath();ctx.moveTo(0,level)
    for(let x=0;x<w;x++){
      const t=x/w
      const peak=Math.max(0,(t-.54)/.46)
      const profile=.039+.04*Math.cos(12*t+n*.93)+.1*(1-t)**5+
        (.11+.08*Math.sin(t*21+n*.79))*peak+.14*peak*peak
      const cut=Math.max(0,profile+ridge[x]*.46-.034*n)
      ctx.lineTo(x,level-h*cut)
    }
    ctx.lineTo(w,level);ctx.closePath()
    ctx.globalAlpha=(night?.18:.13)+n*.047
    ctx.fillStyle=n<2?far:near;ctx.fill()
  }
  const bank=ctx.createLinearGradient(0,level-h*.15,0,level)
  bank.addColorStop(0,'#ece9d900');bank.addColorStop(1,night?'#e9ce9d56':'#f9ecd8aa')
  ctx.globalAlpha=.76;ctx.fillStyle=bank;ctx.fillRect(0,level-h*.15,w,h*.15)

  // Reflections are more broken up in the foreground, where a larger
  // stretch of the surface falls into a single pixel.
  for(let y=0;y<h-level;y++){
    const t=y/(h-level)
    const sy=Math.max(0,Math.min(level-1,Math.floor(level-1-y*.85+(rand()-.5)*(t*h*.16+2))))
    const dx=(rand()-.5)*(4+t*w*.07)
    ctx.globalAlpha=.91-t*.58
    ctx.drawImage(ctx.canvas,0,sy,w,1,dx,level+y,w,1)
  }
  const lake=ctx.createLinearGradient(0,level,0,h)
  lake.addColorStop(0,tint);lake.addColorStop(.63,near);lake.addColorStop(1,paper)
  ctx.globalAlpha=night?.51:.36;ctx.fillStyle=lake;ctx.fillRect(0,level,w,h-level)
  for(let n=0;n<1650;n++){
    const t=rand()**1.3
    const x=rand()*w,y=level+t*(h-level)
    const glint=Math.abs(x-glowX)<(.022+t*.12)*w
    ctx.fillStyle=glint&&rand()>.28?light:(rand()<.55?near:'#fffcf6')
    ctx.globalAlpha=(.06+rand()*(glint?.71:.24))*(1-t*.75)
    ctx.fillRect(x,y,w*(.001+rand()*(.018+.04*t)),Math.max(.55,h*(.001+rand()*.0035)))
  }
  ctx.globalAlpha=1
  // The veil is local to the left-hand text block, not the whole lake.
  ctx.save()
  ctx.scale(1,h/w*.78)
  const fog=ctx.createRadialGradient(w*.16,w*.04,0,w*.16,w*.04,w*.62)
  fog.addColorStop(0,paper);fog.addColorStop(.26,paper);fog.addColorStop(1,'#ffffff00')
  ctx.fillStyle=fog;ctx.fillRect(0,0,w,w*1.3);ctx.restore()
}

// A loose seed and its reflection. The fan bends towards its windward
// edge; all of the barbs meet at the joint, rather than a flat sprite.
function filament(ctx:Pen, x:number, y:number, size:number, angle:number, night:boolean, ghost=false) {
  const rand=randomSeries(810)
  ctx.save();ctx.translate(x,y);ctx.scale(size,ghost?-size:size);ctx.rotate(angle)
  const silk=night?'#fff7de':'#183f53'
  const husk=night?'#d09c62':'#935932'
  ctx.strokeStyle=silk;ctx.lineCap='round'
  ctx.beginPath();ctx.moveTo(0,-.05);ctx.quadraticCurveTo(-.05,-.27,0,-.54)
  ctx.lineWidth=.011;ctx.globalAlpha=ghost?.24:.82;ctx.stroke()
  ctx.translate(0,-.54)
  for(let i=-30;i<=30;i++){
    const f=i/30, a=f*1.42+rand()*.08
    const r=(.37+rand()*.086)*(1-.12*Math.abs(f))
    const tx=Math.sin(a)*r*1.17,ty=-Math.cos(a)*r*.62-Math.abs(f)*.115
    ctx.beginPath();ctx.moveTo(0,0)
    ctx.quadraticCurveTo(tx*.46+f*.047,ty*.47+.085,tx,ty)
    ctx.lineWidth=.003+rand()*.005
    ctx.globalAlpha=ghost?.08:(.22+rand()*.45)
    ctx.stroke()
    ctx.fillStyle=silk
    ctx.beginPath();ctx.arc(tx,ty,.002+rand()*.006,0,2*Math.PI);ctx.fill()
  }
  ctx.translate(0,.54);ctx.fillStyle=husk;ctx.globalAlpha=ghost?.22:1
  ctx.beginPath();ctx.moveTo(0,0);ctx.bezierCurveTo(.046,-.04,.013,-.15,-.018,-.18)
  ctx.bezierCurveTo(-.05,-.15,-.029,-.018,0,0);ctx.fill();ctx.restore()
}

export function lakePainter(canvas:HTMLCanvasElement, style:Tonality) {
  const ctx=canvas.getContext('2d',{alpha:false})
  if(!ctx||!canvas.clientWidth||!canvas.clientHeight) return
  const density=Math.min(window.devicePixelRatio||1,2,800/canvas.clientWidth)
  const w=canvas.width=Math.ceil(canvas.clientWidth*density)
  const h=canvas.height=Math.ceil(canvas.clientHeight*density)
  const level=Math.round(h*.53),depth=h-level
  const picture=document.createElement('canvas')
  picture.width=w;picture.height=h
  const pen=picture.getContext('2d',{alpha:false,willReadFrequently:true})
  if(!pen) return
  paintShore(pen,w,h,level,style)
  const base=pen.getImageData(0,level,w,depth).data
  const frame=ctx.createImageData(w,depth)
  const sim=new WaterSurface(Math.max(80,Math.round(canvas.clientWidth*.5)),Math.max(40,Math.round(canvas.clientHeight*.58)))
  const seedAt=.79
  const xMap=Int32Array.from({length:w},(_,i)=>1+Math.floor(i*(sim.width-2)/w))
  const yMap=Int32Array.from({length:depth},(_,i)=>1+Math.floor(i*(sim.rows-2)/depth))

  // A normal map refracts the actual reflected shoreline. Short waves
  // catch the light; the simulation resolution is independent of DPR.
  function refract() {
    const q=sim.height,s=sim.width,out=frame.data
    for(let y=0;y<depth;y++){
      const offset=yMap[y]*s
      for(let x=0;x<w;x++){
        const p=offset+xMap[x],ix=(y*w+x)*4
        const dx=q[p-1]-q[p+1],dy=q[p-s]-q[p+s]
        const sourceX=Math.min(w-1,Math.max(0,Math.round(x+dx*w*.021)))
        const sourceY=Math.min(depth-1,Math.max(0,Math.round(y+dy*depth*.085)))
        const source=(sourceY*w+sourceX)*4
        const shine=Math.min(86,Math.max(-57,dx*38-dy*97))
        out[ix]=base[source]+shine
        out[ix+1]=base[source+1]+shine
        out[ix+2]=base[source+2]+shine*.94
        out[ix+3]=255
      }
    }
    ctx!.putImageData(frame,0,level)
  }
  function render(elapsed:number, active:boolean) {
    ctx!.drawImage(picture,0,0)
    if(active)refract()
    const fall=Math.max(0,1-elapsed/660)
    const drift=Math.max(0,1-elapsed/2340)
    const sx=w*(seedAt-fall*.06),sy=level+depth*.41-h*.27*fall
    const size=Math.min(w*.232,h*.69)
    const tilt=.28+fall*.12+Math.cos(elapsed/225)*.09*drift
    if(!fall){
      filament(ctx!,sx,sy,size,tilt,style.night,true)
      ctx!.save()
      for(let n=0;n<4;n++){
        const t=elapsed>2350?1:Math.min(1,Math.max(0,(elapsed-650-n*57)/1400))
        const r=size*(.08+n*.19)*(.45+t*.55)
        ctx!.beginPath();ctx!.ellipse(sx,sy,r,r*.17,0,n%2,Math.PI*2-.22*(n%2))
        ctx!.globalAlpha=(.92-.17*n)*t
        ctx!.strokeStyle=style.night?'#ffffea':'#effcff';ctx!.lineWidth=Math.max(1.25,density*1.1);ctx!.stroke()
        ctx!.translate(0,density*.9)
        ctx!.globalAlpha*=style.night?.52:.88;ctx!.strokeStyle='#163f58';ctx!.stroke()
        ctx!.translate(0,-density*.9)
      }
      ctx!.restore()
    }
    filament(ctx!,sx,sy,size,tilt,style.night)
  }
  return {
    render, step:()=>sim.step(),
    drop:()=>sim.touch(seedAt,.41,1.75,3.7),
    ripple:(u:number,v:number,force:number)=>sim.touch(u,Math.max(.12,Math.min(.91,(v-.53)/.47)),force,3.6)
  }
}
