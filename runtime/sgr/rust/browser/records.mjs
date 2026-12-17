// Transport batching only; Rust retains semantic authority. No model JSON parsing here.
export async function feedRecords(chunks,submit,{signal,maxRecords=16,maxBytes=65536}={}){
  const decoder=new TextDecoder('utf-8',{fatal:true});let tail='',count=0;const enc=new TextEncoder();
  const check=()=>{if(signal?.aborted)throw new Error('cancelled')};
  async function dispatch(lines){let batch=[],bytes=0;for(const line of lines){check();if(!line.trim())continue;const n=enc.encode(line).length;if(n>24576)throw new Error('record limit');if(batch.length&&(batch.length>=maxRecords||bytes+n+1>maxBytes)){await submit(batch);count+=batch.length;batch=[];bytes=0;}batch.push(line);bytes+=n+1;}if(batch.length){await submit(batch);count+=batch.length;}}
  for await(const chunk of chunks){check();if(!(chunk instanceof Uint8Array)||chunk.length>65536)throw new Error('chunk limit');tail+=decoder.decode(chunk,{stream:true});const lines=tail.split('\n');tail=lines.pop();if(enc.encode(tail).length>24576)throw new Error('record limit');await dispatch(lines);}
  tail+=decoder.decode();await dispatch([tail]);check();return BigInt(count);
}

// Bounds a stuck next(), not the total lifetime of a long healthy generation.
// Closing an uncooperative iterator is best effort. Host must also abort real fetch.
export async function* boundedChunks(source,{signal,idleMs=30000}={}){
 if(!Number.isFinite(idleMs)||idleMs<1||idleMs>300000)throw Error('source idle budget');
 const it=source[Symbol.asyncIterator]?.()??source[Symbol.iterator]();let done=false;
 try{for(;;){if(signal?.aborted)throw Error('cancelled');let timer,listener;
   const alarm=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('source idle deadline')),idleMs);listener=()=>reject(Error('cancelled'));signal?.addEventListener('abort',listener,{once:true});if(signal?.aborted)listener();});
   let result;try{result=await Promise.race([Promise.resolve().then(()=>it.next()),alarm]);}finally{clearTimeout(timer);signal?.removeEventListener('abort',listener);}
   if(result.done){done=true;return;}yield result.value;
 }}finally{if(!done){try{Promise.resolve(it.return?.()).catch(()=>{});}catch{}}}
}
