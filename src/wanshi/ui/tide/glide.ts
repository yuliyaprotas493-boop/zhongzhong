// Picture position is measured in choices, not wrapped indices. The reel,
// camera rail and lens share one physical timeline, not one tween per tap.
// Exact critical response on each substep; events only change the destination.
class Motor{
 x:number
 speed=0
 constructor(position=0){this.x=position}
 move(goal:number,w:number,dt:number){
  const d=this.x-goal,b=this.speed+w*d,k=Math.exp(-w*dt)
  this.x=goal+(d+b*dt)*k
  this.speed=(this.speed-w*b*dt)*k
  if(Math.abs(this.x-goal)<.00004&&Math.abs(this.speed)<.0007)this.land(goal)
 }
 land(goal:number){this.x=goal;this.speed=0}
}
export class Glide{
 readonly reel:Motor
 readonly side=new Motor()
 readonly rise=new Motor()
 readonly lens=new Motor()
 private target:number
 private at=0
 private grip=false
 private stroke=0
 private lastStep=-1e4
 private churn=0
 private readonly count:number
 constructor(q:number,count=25){this.target=q;this.count=count;this.reel=new Motor(q)}
 get choice(){return Math.round(this.target)}
 get active(){return this.target!==this.reel.x||this.reel.speed!==0||this.rise.x!==0||this.side.x!==0||this.lens.x!==0}
 set(goal:number,now:number,grip=false,snap=false){
  if(snap||!this.at){
   this.reel.land(goal)
   this.side.land(0);this.rise.land(0);this.lens.land(0)
   this.at=now;this.stroke=0;this.churn=0;this.lastStep=-1e4
  }else this.advance(now)
  // Repeated keys or a burst of synthetic events can request whole extra
  // revolutions before a single frame. Aim for the nearest equivalent
  // winding at the extrapolated eye. Neither pose nor velocity jumps.
  const d=goal-this.reel.x-.042*this.reel.speed
  const aim=goal-(grip?0:this.count*Math.round(d/this.count))
  // Never start another dolly for each tap. Opposing strokes in the
  // same sweep ask the camera to stay wide while the reel turns freely.
  // A held drag is one stroke, not a sequence of unrelated taps.
  const diff=aim-this.target
  const dir=Math.sign(diff-this.count*Math.round(diff/this.count))
  if(!snap&&!grip&&!this.grip&&dir){
   const rapid=Math.min(1,Math.max(0,(322-(now-this.lastStep))/174))
   const cross=dir*this.stroke<0
   this.churn=Math.max(this.churn,rapid*rapid*(3-2*rapid)*(cross?.93:.29))
   this.stroke=dir;this.lastStep=now
  }else if(grip)this.stroke=0
  this.grip=grip;this.target=aim
 }
 advance(now:number){
  if(now<=this.at)return
  let delta=(now-this.at)*.001
  // Resuming a suspended tab never replays stale gestures.
  if(delta>1.3){this.set(this.target,now,false,true);return}
  this.at=now
  if(!this.active)return
  while(delta>1e-6){
   const dt=Math.min(delta,.008)
   const far=Math.max(0,Math.abs(this.target-this.reel.x)-1.2)
   this.reel.move(this.target,this.grip?81:19/Math.sqrt(1+.32*far**1.36),dt)
   const v=this.reel.speed,track=Math.tanh(v*.27)
   // Two separate rails. The travelling eye gathers a leading angle;
   // the focus pull has its own inertia and is not reset by a reversal.
   this.side.move(track,26,dt)
   if(now-1000*delta>this.lastStep+135)this.churn=Math.max(0,this.churn-3.85*dt)
   const forward=track*track*(1-this.churn)
   this.rise.move(forward,19,dt)
   this.lens.move(.73*this.rise.x+.27*track*track*(1-this.churn),21,dt)
   delta-=dt
  }
 }
}

// The eye has no catalogue target. A drag moves it on a bounded dolly,
// without inertia after release. Only an explicit home command recentres.
// Integrating the previous target at the time of each input makes reversals
// independent of the pointer sampling rate (pen / touch / mouse).
export class Eye{
 readonly x=new Motor()
 readonly y=new Motor()
 readonly z=new Motor()
 private u=0
 private v=0
 private n=0
 private at=0
 private speed=106
 private lensSpeed=86
 get offset(){return this.u!==0||this.v!==0||this.n!==0}
 get active(){return this.x.x!==this.u||this.y.x!==this.v||this.x.speed!==0||this.y.speed!==0||this.z.x!==this.n||this.z.speed!==0}
 move(dx:number,dy:number,now:number,instant:boolean){
   this.advance(now,instant)
   const home=!dx&&!dy
   this.u=home?0:Math.min(1,Math.max(-1,this.u+dx))
   this.v=home?0:Math.min(1,Math.max(-1,this.v+dy))
   this.speed=home?17:106
   if(home){this.n=0;this.lensSpeed=17}
   if(instant){this.x.land(this.u);this.y.land(this.v);this.z.land(this.n)}
   return this.offset
 }
 approach(by:number,now:number,instant:boolean){
   if(!Number.isFinite(by))return this.offset
   this.advance(now,instant)
   this.n=Math.min(1,Math.max(0,this.n+by));this.lensSpeed=86
   if(instant)this.z.land(this.n)
   return this.offset
 }
 advance(now:number,instant:boolean){
   const dt=(now-this.at)*.001
   if(dt>0)this.at=now
   if(!this.active)return
   if(instant||dt>.39){this.x.land(this.u);this.y.land(this.v);this.z.land(this.n);return}
   if(dt>0){
    this.x.move(this.u,this.speed,dt);this.y.move(this.v,this.speed,dt);this.z.move(this.n,this.lensSpeed,dt)
   }
 }
}
