// 「渡」: an original, unmetered two-voice small piano. No recording, fetch
// or audio allocation unless the player touches the score control.
let release:(()=>void)|undefined,timeout=0
export function holding(){clearTimeout(timeout);return Boolean(release)}
export function part(){timeout=window.setTimeout(()=>switchSound(false),210)}
export function switchSound(on:boolean){
 clearTimeout(timeout)
 if(on&&!release&&typeof AudioContext!=='undefined')release=play()
 if(!on){release?.();release=undefined}
 return Boolean(release)
}
function play(){
 const s=new AudioContext()
 void s.resume().catch(()=>{})
 const master=s.createGain(),body=s.createBiquadFilter()
 const tap=s.createDelay(1),reflection=s.createGain(),loss=s.createBiquadFilter()
 tap.delayTime.value=.362;reflection.gain.value=.161
 loss.type='lowpass';loss.frequency.value=1610
 body.type='lowpass';body.frequency.value=4100
 body.connect(master);master.connect(s.destination)
 body.connect(tap);tap.connect(loss);loss.connect(reflection);reflection.connect(master);reflection.connect(tap)
 master.gain.setValueAtTime(.00001,s.currentTime)
 master.gain.linearRampToValueAtTime(.86,s.currentTime+.31)
 const notes:number[][]=[]
 // 6/8. The new line starts before the old one's overtones vanish.
 const melody=[
  [64,69,71,76,0,74],[73,0,71,69,0,64],[66,68,71,73,0,76],[71,0,0,0,69,71],
  [73,76,78,81,0,80],[76,0,0,73,71,69],[68,71,76,74,0,68],[69,0,0,0,0,64],
  [66,0,69,73,76,0],[71,0,0,64,0,68],[69,71,73,74,0,69],[68,0,64,66,0,0],
  [64,69,71,76,80,81],[78,0,76,73,0,69],[71,73,74,71,0,68],[69,0,0,0,0,0]
 ]
 const low=[45,49,50,52,54,49,50,45,42,40,38,40,45,42,40,45]
 const dt=.349
 for(let i=0;i<melody.length;i++){
  const t=i*dt*6,b=low[i]
  notes.push([t,b,3.9,.47],[t+dt*2.96,b+7,2.88,.315],[t+dt*4.1,b+12,2.1,.23])
  for(let j=0;j<6;j++){
   const n=melody[i][j]
   if(!n)continue
   notes.push([t+dt*j+.017*Math.sin(i*5.7+j*1.8)+.018,n,melody[i][j+1]&&i!==15?1.54:3.46,.86+(j%3?-.14:.13)+.04*Math.cos(i*.9)])
  }
 }
 function note(midi:number,at:number,time:number,level:number){
  const hz=440*2**((midi-69)/12)
  for(const [r,v,t] of [[1,.172,1],[2.003,.052,.53],[3.012,.025,.38],[4.033,.014,.24],[.9985,.063,.85]]){
   const o=s.createOscillator(),env=s.createGain(),d=time*t
   o.frequency.value=hz*r
   env.gain.setValueAtTime(.000001,at)
   env.gain.linearRampToValueAtTime(v*level,at+(r<2?.023:.011))
   env.gain.exponentialRampToValueAtTime(.00002,at+d)
   o.connect(env);env.connect(body);o.start(at);o.stop(at+d+.02)
  }
 }
 notes.sort((a,b)=>a[0]-b[0])
 let start=s.currentTime+.047,index=0
 const schedule=()=>{
  while(start+notes[index][0]<s.currentTime+.92){
   const [t,n,d,v]=notes[index++]
   if(start+t>=s.currentTime)note(n,start+t,d,v)
   if(index===notes.length){start+=38;index=0}
  }
 }
 schedule()
 const job=window.setInterval(schedule,347)
 return ()=>{
  clearInterval(job)
  const now=s.currentTime
  master.gain.cancelScheduledValues(now);master.gain.setValueAtTime(master.gain.value,now)
  master.gain.linearRampToValueAtTime(0,now+.17)
  window.setTimeout(()=>void s.close().catch(()=>{}),195)
 }
}
