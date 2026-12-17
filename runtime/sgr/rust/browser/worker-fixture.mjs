// TEST ONLY. Synthetic bridge with actual worker execution, no Rust semantics.
export function makeFixture(epoch){
 let seq=0n,gen=0n,packets=[],active=new Set();const stamp=()=>({epoch:String(epoch),seq:String(seq)});
 const emit=(g,patches)=>{seq++;packets.push({stamp:stamp(),frames:[{generation:String(g),patches}],state:[],dirtyViews:[],dirtyNodes:[],topology:null});};
 const ok=()=>JSON.stringify({ok:true,pressure:false,latest:stamp()});
 return {
  profile:()=>JSON.stringify({major:1,minor:0,features:15}),
  begin(){gen++;active.add(gen);return gen;},
  model_records(g,lines){const records=lines.split('\n').map(JSON.parse);for(const r of records){if(r.fault==='hang'){while(true){/* deliberate infinite computation in isolated test Worker */}}if(r.fault==='close'){self.close();return;}if(r.fault==='throw')throw Error('injected failure');if(r.fault==='bad-reply')return '{';if(r.fault==='gap'){seq++;}if(r.fault==='after-write'){emit(g,r.patches);while(true){}}if(!active.has(g))throw Error('generation');emit(g,r.patches);}return JSON.stringify({ok:true,pressure:false,accepted:records.length});},
  finish(g){active.delete(g);emit(g,[{op:'commit'}]);return ok();},cancel(g){active.delete(g);emit(g,[{op:'abort'}]);return ok();},
  pull(e,after){return JSON.stringify({packets:packets.filter(p=>BigInt(p.stamp.seq)>after),latest:stamp()});},ack(e,n){packets=packets.filter(p=>BigInt(p.stamp.seq)>n);},feedback(){},
 };
}
