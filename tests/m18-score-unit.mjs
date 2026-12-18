import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { validShortScore } from '../src/wanshi/genui/schema/shortScore.ts';
import { shortScoreWav, renderShortScoreWav } from '../src/wanshi/genui/resources/shortScoreWav.ts';
import { controlError } from '../src/wanshi/genui/fieldValidation.ts';
import { createLocalMediaPool } from '../src/wanshi/genui/resources/localMedia.ts';

const n=[0,1000,60,.65,'pluck'];
const same=(count)=>Array.from({length:count},()=>n);
const rejected=[null,[],[{}],[['0',500,60,1,'tone']],[[0,0,60,1,'tone']],[[15999,100,60,1,'tone']],
 [[0,100,85,1,'tone']],[[0,100,50,NaN,'tone']],[[0,100,50,1,'file']],[[0,100,60,1,'tone',9]],same(7),
 Array.from({length:33},(_,i)=>[i*100,100,50,.8,'air'])];
for (const x of rejected) {assert.equal(validShortScore(x),false);assert.equal(shortScoreWav(x),undefined);}
assert.equal(validShortScore(same(6)),true);
assert.equal(validShortScore(same(6).concat([[1000,200,70,.6,'tone']])),true);
for(const p of [
 {kind:'audio',asset:'model-score'}, {kind:'video',asset:'model-score',score:[n]},
 {kind:'audio',asset:'local-audio',score:[n]}, {kind:'audio',asset:'https://example.invalid/cue',score:[n]}
])assert.equal(controlError('Media',p,'render'),'invalid score source');
assert.equal(controlError('Media',{kind:'audio',asset:'model-score',score:[n]},'render'),undefined);
assert.equal(controlError('Media',{kind:'video',asset:'local-video'},'render'),undefined);

const long=Array.from({length:24},(_,i)=>[Math.floor(i/6)*4000,4000,48+i%6,.7,'air']);
const t=performance.now(),wav=shortScoreWav(long), ms=performance.now()-t;
assert.ok(wav);const v=new DataView(wav);assert.equal(v.getUint32(24,true),24000);assert.equal(wav.byteLength,770924);
const digest=x=>createHash('sha256').update(new Uint8Array(x)).digest('hex');
assert.equal(digest(wav),digest(shortScoreWav(long)));
assert.notEqual(digest(shortScoreWav([n])),digest(shortScoreWav([[0,1000,67,.65,'pluck']])));
let peak=0;for(let i=44;i<wav.byteLength;i+=2)peak=Math.max(peak,Math.abs(v.getInt16(i,true)));
assert.ok(peak>1000 && peak<30000);
let active=true,narrating=false;
const media=createLocalMediaPool(()=>narrating).host(()=>active);
assert.equal(media.local.accept('model-score'),undefined);
assert.equal(media.resolve('model-score','original'),undefined);
const cancellation=new AbortController(); cancellation.abort();
assert.equal(await renderShortScoreWav(long,cancellation.signal),undefined);
assert.equal(digest(await renderShortScoreWav(long)),digest(wav));
const lease=await media.local.acquireScore([n]);assert.ok(lease.src.startsWith('blob:'));lease.release();lease.release();
narrating=true;assert.equal(await media.local.acquireScore([n]),undefined);
narrating=false;active=false;assert.equal(await media.local.acquireScore([n]),undefined);
console.log(JSON.stringify({shapeRejections:rejected.length,maxPolyphony:6,narrationAndInactiveBlock:true,
 durationSeconds:16.06,wavSize:wav.byteLength,peak,maxCaseWarmOrColdCloudMs:+ms.toFixed(2),determinism:true}));
