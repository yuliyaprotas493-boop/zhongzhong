import http from 'node:http'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const origin='http://127.0.0.1:4197'
let calls=0
const upstream=http.createServer((req,res)=>{
 assert.equal(req.headers.authorization,'Bearer synthetic-credential')
 calls++
 setTimeout(()=>res.end('data: [DONE]\n\n'),140)
}).listen(4198,'127.0.0.1')
const child=spawn(process.execPath,['server.mjs'],{env:{MODEL_NAME:'test',MODEL_ENDPOINT:'http://127.0.0.1:4198',MODEL_KEY:'synthetic-credential',PORT:'4197'}})
try{
 let html=''
 for(let i=0;i<30&&!html;i++){
  try{html=await(await fetch(origin)).text()}catch{await new Promise(r=>setTimeout(r,100))}
 }
 assert.ok(html.includes('zz-model')&&!html.includes('synthetic-credential'))
 const send=(o=origin)=>fetch(origin+'/api/chat/completions',{method:'POST',headers:{Origin:o,Authorization:'Bearer same-origin'},body:JSON.stringify({model:'test',stream:true,messages:[]})})
 assert.equal((await send('https://other.invalid')).status,403)
 const results=await Promise.all([send(),send()])
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
 assert.equal(calls,1)
 assert.match(await results.find(r=>r.ok).text(),/DONE/)
 console.log('local proxy ok')
}finally{child.kill();upstream.closeAllConnections();upstream.close()}
