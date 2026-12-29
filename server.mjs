// Optional private origin. In public mode an authenticating reverse proxy
// must strip client-supplied X-ZZ-Trusted-Proxy and inject the server-only secret
// after authenticating the user. Proxy proof is NOT per-user authentication or
// a spending budget. Loopback-only development retains the original behavior.
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {timingSafeEqual} from 'node:crypto'
const {MODEL_ENDPOINT,MODEL_KEY,MODEL_NAME,PORT='4173',PUBLIC_ORIGIN,TRUSTED_PROXY_SECRET,MODEL_PROXY_MAX_INFLIGHT='4'}=process.env
const origin=PUBLIC_ORIGIN||'http://127.0.0.1:'+PORT
const parsedOrigin=new URL(origin)
if(parsedOrigin.origin!==origin||!['http:','https:'].includes(parsedOrigin.protocol))throw Error('Invalid PUBLIC_ORIGIN')
const publicIngress=!['127.0.0.1','localhost','[::1]'].includes(parsedOrigin.hostname)
if(publicIngress&&(parsedOrigin.protocol!=='https:'||!TRUSTED_PROXY_SECRET||Buffer.byteLength(TRUSTED_PROXY_SECRET)<32))
 throw Error('Public ingress requires HTTPS and an authenticated reverse proxy with TRUSTED_PROXY_SECRET (at least 32 bytes)')
const maxInflight=Number(MODEL_PROXY_MAX_INFLIGHT)
if(!Number.isSafeInteger(maxInflight)||maxInflight<1||maxInflight>32)throw Error('Invalid MODEL_PROXY_MAX_INFLIGHT (1–32)')
function verifiedIngress(req){
 if(!publicIngress)return true
 const supplied=req.headers['x-zz-trusted-proxy']
 if(typeof supplied!=='string')return false
 const a=Buffer.from(supplied),b=Buffer.from(TRUSTED_PROXY_SECRET)
 return a.length===b.length&&timingSafeEqual(a,b)
}
if(!MODEL_KEY||!MODEL_NAME||!/^[\w./:-]{1,150}$/.test(MODEL_NAME)||!MODEL_ENDPOINT)throw Error('Set MODEL_ENDPOINT, MODEL_KEY, MODEL_NAME')
const upstream=new URL(MODEL_ENDPOINT)
if(upstream.protocol!=='https:'&&!(upstream.protocol==='http:'&&upstream.hostname==='127.0.0.1'))throw Error('Use HTTPS')
const base=new URL('./dist/',import.meta.url)
const mime={html:'text/html; charset=utf-8',css:'text/css',js:'text/javascript',json:'application/json',mjs:'text/javascript',wasm:'application/wasm'}
const auditAssets=new Set([
 '/assets/r22/observer.mjs',
 '/assets/r22/worker-client.mjs',
 '/assets/r22/worker-endpoint.mjs',
 '/assets/r22/worker-server.mjs',
 '/assets/r22/compat.mjs',
 '/assets/r22/pkg/sgr_stream.js',
 '/assets/r22/pkg/sgr_stream_bg.wasm',
])
const pending=new Set()
createServer({requestTimeout:30000,headersTimeout:15000},async(req,res)=>{
 const stop=status=>{res.statusCode=status;res.end()}
 try{
  if(req.headers.host!==parsedOrigin.host||!verifiedIngress(req))return stop(403)
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Frame-Options','DENY')
  const path=req.url.split('?')[0]
  if(req.method==='GET'&&(auditAssets.has(path)||/^\/(?:index\.html|version\.json|assets\/[\w.-]+\.(?:css|js|wasm)|wasm\/[\w.-]+\.wasm)?$/.test(path))){
   const file=path==='/'?'index.html':path.slice(1)
   let data=await readFile(new URL(file,base))
   if(file==='index.html')data=data.toString().replace('<head>','<head><meta name="zz-model" content="'+MODEL_NAME+'">')
   res.setHeader('Content-Type',mime[file.split('.').pop()])
   return res.end(data)
  }
  if(path!=='/api/chat/completions'||req.method!=='POST')return stop(404)
  if(req.headers.origin!==origin||req.headers.authorization!=='Bearer same-origin')return stop(403)
  let size=0
  const chunks=[]
  for await(const c of req){if((size+=c.length)>4194304)return stop(413);chunks.push(c)}
  let body
  try{body=JSON.parse(Buffer.concat(chunks))}catch{return stop(400)}
  if(!Array.isArray(body?.messages)||body.model!==MODEL_NAME)return stop(422)
  const payload=JSON.stringify(body)
  if(pending.has(payload))return stop(409)
  if(pending.size>=maxInflight){res.setHeader('Retry-After','1');return stop(429)}
  if(res.destroyed)return
  pending.add(payload)
  try{
   const controller=new AbortController()
   res.on('close',()=>controller.abort())
   const r=await fetch(upstream,{method:'POST',headers:{Authorization:'Bearer '+MODEL_KEY,'Content-Type':'application/json'},body:payload,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(300000)]),redirect:'error'})
   if(!r.ok||!r.body){await r.body?.cancel();return stop(r.status)}
   res.setHeader('Content-Type',body.stream?'text/event-stream':'application/json')
   await pipeline(Readable.fromWeb(r.body),res)
  }finally{pending.delete(payload)}
 }catch{if(res.headersSent)res.destroy();else stop(502)}
}).listen(Number(PORT),'127.0.0.1')
