// Run: node --experimental-transform-types --loader ./tests/s-series-resolve.mjs tests/turn_read.mjs [--bench]
// Tests the exact imported candidate. Reference functions transcribed from Composition engine.ts.
import assert from 'node:assert/strict';
import { reactive } from 'vue';
import { previousStory, lastProseLines, LineCursor, ProseCursor } from '../src/wanshi/core/kernel/turnRead.ts';
import { isStoryMessage } from '../src/wanshi/core/turnKind.ts';
import { isProseLine } from '../src/wanshi/core/hookWorklist.ts';
const oldPrior=(messages,boundary)=>messages.slice(boundary ? boundary+1:0,-1).reverse().find(m=>m.role==='assistant'&&isStoryMessage(m))?.content??'';
const oldLines=text=>text.split('\n').filter(isProseLine).slice(-3);
function oldTrack(chunks, note, reject) {
 let proseTail='',tailAt=0,sawEnding=false;
 for(let at=0;at<chunks.length;at++){
   const text=chunks[at];
   const lines=(proseTail+text).split('\n');
   const tail=lines.pop();
   const firstChunkLine=text.split('\n',1)[0];
   lines.forEach((line,index)=>note(line,index===0&&!firstChunkLine.trim()&&tailAt?tailAt:at));
   if(tail!==proseTail||lines.length) tailAt=at;
   proseTail=tail;
   if(reject&&at===chunks.length-1)return sawEnding;
   sawEnding ||= /(?:^|\n)\s*\[终\]/.test(proseTail) || lines.some(line=>line.trimStart().startsWith('[终]'));
 }
 note(proseTail,tailAt);
 return sawEnding;
}
function newTrack(chunks,note,reject){
 const prose=new ProseCursor(note);
 for(let at=0;at<chunks.length;at++){
  prose.push(chunks[at],at);
  if(reject&&at===chunks.length-1)return prose.sawEnding();
  prose.acceptBudget();
 }
 prose.finish();
 return prose.sawEnding();
}
function oldFrames(chunks) {
 const frames=[];let sseBuffer='';
 for(const chunk of chunks) {
  sseBuffer+=chunk;
  let idx;
  while ((idx=sseBuffer.indexOf('\n'))>=0) {
   const line=sseBuffer.slice(0,idx).replace(/\r$/,'');
   sseBuffer=sseBuffer.slice(idx+1);
   frames.push(line);
  }
 }
 return [frames,sseBuffer]
}
function newFrames(chunks) {
 const frames=[],c=new LineCursor();
 for(const chunk of chunks){
  c.accept(chunk);
  for(let frame;(frame=c.next())!==undefined;)frames.push(frame.replace(/\r$/,''));
 }
 return [frames,c.tail];
}
function trace(fn,chunks,reject){
 const notes=[];
 return [fn(chunks,(line,at)=>notes.push([line,at]),reject),notes]
}
let seed=20261213;
const rand=n=>((seed=Math.imul(seed,1664525)+1013904223>>>0)%n);
const pick=list=>list[rand(list.length)];
const sample=['', ' ', '\t','\r','\n','\r\n','\n\n','\n\r','\n\n\n','\u3000','\ufeff','\u2028','\ud83d','\udc26','\0','\u200d','[','终',']','[终]','[思]','[选]','\n  [终]','123','>','。','\n    ','# ','🐤','一','跨过石桥','data: [DONE]','    \n[终]\n  '];
function check(chunks) {
 for(const reject of [true,false])assert.deepEqual(trace(newTrack,chunks,reject),trace(oldTrack,chunks,reject),JSON.stringify(chunks));
 assert.deepEqual(newFrames(chunks),oldFrames(chunks));
 assert.deepEqual(lastProseLines(chunks.join('')),oldLines(chunks.join('')));
}
function messages(n){
 return Array.from({length:n},(_,i)=>({content:'从前有座山'+i,turnKind:'story',role:i%2?'user':'assistant'}));
}
if(!process.argv.includes('--bench')){
 for(let i=0;i<6000;i++){
   check(Array.from({length:rand(76)},()=>pick(sample)));
   const list=messages(rand(256));
   for(let j=0;j<Math.min(list.length,16);j++)list[list.length-j-1].turnKind=pick(['meta','story','system',undefined]);
   const boundary=pick([0,0,1,-1,-9,rand(256),rand(256)/2,NaN,Infinity,-Infinity,-0.6,'5',null]);
   assert.equal(previousStory(list,boundary),oldPrior(list,boundary));
 }
 const s='\n[终]\r\n  第一句。\n \n[思]说明\n接着\n[终]';
 let n=0;
 for(let i=0;i<=s.length;i++)for(let j=i;j<=s.length;j++){check([s.slice(0,i),s.slice(i,j),s.slice(j)]);n++}
 const bytes=Buffer.from('data: {"delta":"龙🐲过江。"}\r\n\r\ndata: [DONE]\n\n','utf8');
 for(let i=1;i<=bytes.length;i++){
  const d=new TextDecoder(),chunks=[];
  for(let j=0;j<bytes.length;j+=i)chunks.push(d.decode(bytes.subarray(j,j+i),{stream:true}));
  chunks.push(d.decode()); check(chunks);
 }
 console.log('PASS differential: 6000 seeded text/history; '+n+' three-way splits; '+bytes.length+' UTF-8 chunk widths; complete and interrupted budget fences.');
 process.exit(0);
}
let proseSink=0;
const blank=(line,at)=>{ if(isProseLine(line)) proseSink+=line.length+at; };
let sink=0;
const consume=x=>{if(typeof x==='string') sink+=x.length;else if(Array.isArray(x))sink+=x.length+(x.at(-1)?.length||0);else sink+=Number(x)};
function probe(name,oldF,newF,iterations){
 assert.deepEqual(oldF(),newF());
 const out={name,iterations,raw:{base:[],next:[]},cpu:{base:[],next:[]}};
 const take=(fn,n,key)=>{const cpu=process.cpuUsage();const t=process.hrtime.bigint();for(let i=0;i<n;i++)consume(fn());const ms=Number(process.hrtime.bigint()-t)/1e6/n;const used=process.cpuUsage(cpu);if(key)out.cpu[key].push((used.user+used.system)/1000/n);return ms};
 for(let i=0;i<4;i++){take(oldF,1);take(newF,1)}
 for(let i=0;i<9;i++) {
   for(const [key,fn] of (i%2?[['base',oldF],['next',newF]]:[['next',newF],['base',oldF]]))out.raw[key].push(take(fn,iterations,key));
 }
 const med=data=>data.slice().sort((a,b)=>a-b)[4];
 out.before_ms=med(out.raw.base);out.after_ms=med(out.raw.next);out.ratio=out.before_ms/out.after_ms;out.cpu_before_ms=med(out.cpu.base);out.cpu_after_ms=med(out.cpu.next);
 console.log(JSON.stringify(out))
}
for(const n of [20,1600,20000]){
 const history=reactive(messages(n));
 probe('prior (Vue reactive),'+n,()=>oldPrior(history,0),()=>previousStory(history,0),n<100?50:n<2000?12:2);
}
for (const n of [12,5000]){
 const text='船夫说：已到对岸。\n'.repeat(n)+'[选]回家';
 probe('focus lines,'+n,()=>oldLines(text),()=>lastProseLines(text),n<100?300:5)
}
for (const [name,chunks,it] of [
 ['short story 2400 chars, 12 chars/delta',Array.from({length:200},(_,i)=>'潮平两岸阔，风正一帆悬'+(i%6===5?'\n':'。')),80],
 ['single line 10000 chars, 1 char/delta',Array(10000).fill('山'),1],
 ['single line 50000 chars, 10 chars/delta',Array(5000).fill('山河故人声犹在耳边响'),1],
 ['protocol 2000 lines, 1 delta',['[选]解释\n'.repeat(2000)],10],
])probe(name,()=>oldTrack(chunks,blank,false),()=>newTrack(chunks,blank,false),it)
for(const [name,chunks,n] of [
 ['sse typical',Array(600).fill('data: {"choices":[{"delta":{"content":"沿江水图"}}]}\r\n\r\n'),25],
 ['fragmented SSE',Array(5000).fill('沿江水图').concat('\r\n'),3],
])probe(name,()=>oldFrames(chunks),()=>newFrames(chunks),n);
console.error('node',process.version,'v8',process.versions.v8,'sink',sink,proseSink)
