import assert from 'node:assert/strict';
import {Host} from '../browser/host.mjs';
import {negotiate,PROFILE} from '../browser/compat.mjs';
let checks=0;const check=(x)=>{assert.ok(x);checks++};
for(let features=0;features<32;features++)for(let required=0;required<32;required++){let ok=true;try{negotiate({...PROFILE,features},required)}catch{ok=false}check(ok===(required<16&&(required&features)===required));}
for(const p of [null,{...PROFILE,major:2},{...PROFILE,minor:1},{...PROFILE,features:-1},{...PROFILE,features:NaN},{...PROFILE,features:2**32}]){assert.throws(()=>negotiate(p));checks++;}
function setup(overrides={},options={}){let acks=0,calls=0;const b={profile:()=>JSON.stringify(PROFILE),pull:()=>JSON.stringify({packets:[],latest:{epoch:'1',seq:'0'}}),ack:()=>acks++,feedback(){},model_records:()=>{calls++;return JSON.stringify({ok:false,pressure:true,accepted:0})},...overrides};const h=new Host(b,{},1n,{maxSteps:8,...options});h.onError=()=>{};h.wait=async()=>{};return {h,counts:()=>({acks,calls})};}
const a=setup({pull:()=>'{invalid'}),good=setup();await assert.rejects(a.h.drain());checks++;check(a.h.failed&&a.h.p.root.inert);check((await good.h.drain())===false&&!good.h.failed);check(a.counts().acks===0);await assert.rejects(a.h.drain(),/quarantined/);checks++;
const gap=setup({pull:()=>JSON.stringify({packets:[{stamp:{epoch:'1',seq:'2'}}],latest:{epoch:'1',seq:'2'}})});await assert.rejects(gap.h.drain());checks++;check(gap.h.failed&&gap.counts().acks===0);
const pressure=setup();await assert.rejects(pressure.h.submitRecords(1n,['x']),/retry budget/);checks++;check(pressure.counts().calls<=8);check(!pressure.h.failed);
const stall=setup({pull:()=>JSON.stringify({packets:[],latest:{epoch:'1',seq:'1'}})});await assert.rejects(stall.h.flush(),/retry budget/);checks++;check(stall.counts().acks===0&&stall.h.failed);
const cancel=setup();const controller=new AbortController();controller.abort();await assert.rejects(cancel.h.submitRecords(1n,['x'],controller.signal),/cancelled/);checks++;check(cancel.counts().calls===0);
const bad=setup({model_records:()=>JSON.stringify({ok:true,pressure:true,accepted:1})});await assert.rejects(bad.h.submitRecords(1n,['x']),/invalid batch receipt/);checks++;check(bad.h.failed);
let seen=0;const semantic=setup({model_records:()=>JSON.stringify(++seen===1?{ok:false,pressure:false,accepted:0,error:'invalid model node'}:{ok:true,pressure:false,accepted:1})});await assert.rejects(semantic.h.submitRecords(1n,['x']),/invalid model node/);checks++;await semantic.h.submitRecords(2n,['y']);check(!semantic.h.failed);
console.log(JSON.stringify({checks,scope:'JS actual Host and compatibility; fake bridge receipts',pressure_calls:pressure.counts().calls}));
